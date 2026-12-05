/**
 * ED Scanner — gemini.js (versi Vercel)
 * Memanggil /api/gemini (serverless function). API key Gemini disimpan di server Vercel,
 * tidak pernah sampai ke browser. Mengembalikan TEKS MENTAH seperti Tesseract,
 * lalu diproses extractExpiryDate() yang sama di app.js.
 * Muat file ini SEBELUM app.js.
 */
'use strict';

const Gemini = (() => {
  const ON_STORE   = 'ed_gemini_on';
  const CODE_STORE = 'ed_access_code';
  const ENDPOINT   = '/api/gemini';
  const TIMEOUT_MS = 30000;
  const MAX_SIDE   = 1600;

  const store = {
    get(k)    { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k)    { try { localStorage.removeItem(k); } catch {} },
  };

  const isEnabled = () => store.get(ON_STORE) !== '0';   // default: aktif
  const isReady   = () => isEnabled();

  /* gambar → base64 JPEG (dikecilkan agar cepat & hemat kuota) */
  function toBase64(dataURL) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width  = Math.max(1, Math.round(img.naturalWidth * s));
        c.height = Math.max(1, Math.round(img.naturalHeight * s));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.92).split(',')[1]);
      };
      img.onerror = () => reject(new Error('Gambar tidak bisa dibaca'));
      img.src = dataURL;
    });
  }

  async function post(b64) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const headers = { 'Content-Type': 'application/json' };
      const code = store.get(CODE_STORE);
      if (code) headers['x-access-code'] = code;

      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers,
        signal: ctrl.signal,
        body: JSON.stringify({ image: b64, mime: 'image/jpeg' }),
      });

      let data = null;
      try { data = await res.json(); } catch {}

      if (!res.ok) {
        const e = new Error(`HTTP ${res.status}`);
        e.status = (data && data.error === 'nokey') ? 'nokey'
                 : (data && data.error === 'code')  ? 'code'
                 : (data && data.status) || res.status;
        throw e;
      }
      return (data && data.text) || '';
    } catch (err) {
      if (err.name === 'AbortError') { const e = new Error('Timeout'); e.status = 'timeout'; throw e; }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /** OCR satu gambar (data URL) → teks mentah. Melempar Error kalau gagal (lalu pindah ke Tesseract). */
  async function ocr(dataURL) {
    const b64 = await toBase64(dataURL);
    try {
      return await post(b64);
    } catch (err) {
      // Server meminta kode akses → tanya sekali, simpan, coba lagi
      if (err.status === 'code') {
        const input = window.prompt('Masukkan kode akses untuk memakai Gemini:');
        if (input) {
          store.set(CODE_STORE, input.trim());
          try { return await post(b64); }
          catch (e2) { if (e2.status === 'code') store.del(CODE_STORE); throw e2; }
        }
      }
      throw err;
    }
  }

  /** Label pendek untuk baris progres. */
  function shortError(err) {
    switch (err && err.status) {
      case 'nokey':   return 'key server kosong';
      case 'code':    return 'kode salah';
      case 'timeout': return 'timeout';
      case 400: case 401: case 403: return 'key ditolak';
      case 429:       return 'kuota habis';
      case 404:       return 'server tak ada';
      default:        return 'gagal';
    }
  }

  /* UI: hanya toggle (key diatur di Vercel) */
  function refreshStatus() {
    const el = document.getElementById('gemini-status');
    const tg = document.getElementById('gemini-toggle');
    if (tg) tg.checked = isEnabled();
    if (!el) return;
    if (isEnabled()) { el.textContent = '✅ Gemini aktif (Tesseract jadi cadangan).'; el.className = 'gemini-status ok'; }
    else             { el.textContent = 'Gemini dimatikan — scan memakai Tesseract saja.'; el.className = 'gemini-status'; }
  }

  function initUI() {
    const tg = document.getElementById('gemini-toggle');
    if (!tg) return;
    tg.addEventListener('change', () => { store.set(ON_STORE, tg.checked ? '1' : '0'); refreshStatus(); });
    refreshStatus();
  }

  document.addEventListener('DOMContentLoaded', initUI);
  if (document.readyState !== 'loading') initUI();

  return { ocr, isReady, shortError };
})();
