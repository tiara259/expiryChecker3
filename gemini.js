/**
 * Vercel Serverless Function — /api/gemini
 * Menyimpan API key Gemini di server (Environment Variables), bukan di browser.
 *
 * Environment Variables (Vercel → Settings → Environment Variables):
 *   GEMINI_API_KEY  (wajib)  API key dari Google AI Studio
 *   ACCESS_CODE     (opsional) kode akses sederhana; kalau diisi, pengguna harus memasukkannya sekali
 *   GEMINI_MODEL    (opsional) default: gemini-2.5-flash
 */

const PROMPT =
  'Gambar ini adalah potongan kemasan produk yang berisi cetakan tanggal kedaluwarsa ' +
  '(bisa dot-matrix atau inkjet, miring, atau di atas warna latar). ' +
  'Salin PERSIS semua teks yang terlihat, satu baris per baris, apa adanya ' +
  '(contoh: "EXP 21 FEB 2029"). Perhatikan baik-baik angka yang mirip (5/6/8/9, 0/O, 1/I). ' +
  'Jangan menjelaskan, jangan menambah teks, jangan menebak yang tidak terlihat. ' +
  'Jika tidak ada teks sama sekali, balas dengan kosong.';

const FALLBACK_MODELS = ['gemini-2.5-flash-lite', 'gemini-2.0-flash'];
const TIMEOUT_MS = 25000;
const MAX_B64_LEN = 4_000_000;   // ≈3 MB gambar; batas body Vercel 4,5 MB

async function callModel(model, b64, mime, key) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [
            { text: PROMPT },
            { inline_data: { mime_type: mime, data: b64 } },
          ] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 256,
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      }
    );
    if (!r.ok) {
      const e = new Error(`Gemini HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    const data = await r.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return parts.map(p => p.text || '').join('\n').trim();
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'method' });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'nokey' });

  // Kode akses opsional
  const need = process.env.ACCESS_CODE;
  if (need && req.headers['x-access-code'] !== need) {
    return res.status(401).json({ error: 'code' });
  }

  const { image, mime } = req.body || {};
  if (typeof image !== 'string' || !image || image.length > MAX_B64_LEN) {
    return res.status(400).json({ error: 'image' });
  }
  const mimeType = mime === 'image/png' ? 'image/png' : 'image/jpeg';

  const first = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const models = [first, ...FALLBACK_MODELS.filter(m => m !== first)];

  let lastStatus = 502;
  for (const m of models) {
    try {
      const text = await callModel(m, image, mimeType, key);
      return res.status(200).json({ text, model: m });
    } catch (err) {
      lastStatus = err.name === 'AbortError' ? 504 : (err.status || 502);
      // key salah / diblokir → model lain tidak akan menolong
      if ([400, 401, 403].includes(err.status)) break;
    }
  }
  return res.status(lastStatus).json({ error: 'upstream', status: lastStatus });
};
