const { HttpError } = require('./util');

class Invalid extends Error {}
const need = (cond, msg) => { if (!cond) throw new Invalid(msg); };
const str = (v, max = 255) => String(v === undefined || v === null ? '' : v).trim().slice(0, max);

// Membungkus handler form: error validasi -> flash + kembali ke halaman form (nilai isian dipertahankan).
function safe(handler, back) {
  return async (c) => {
    try { await handler(c); } catch (e) {
      if (!(e instanceof Invalid)) throw e;
      const old = {};
      for (const [k, v] of Object.entries(c.body || {})) {
        if (k[0] !== '_' && typeof v === 'string' && v.length <= 300 && !/password|image|logo|proof|qris/i.test(k)) old[k] = v;
      }
      const to = typeof back === 'function' ? back(c) : back;
      // isian lama hanya dipulihkan di halaman tujuan (bukan nyangkut ke form lain)
      if (JSON.stringify(old).length < 2500) { c.session.old = old; c.session.oldPath = String(to).split('?')[0]; } else { delete c.session.old; delete c.session.oldPath; }
      c.flash('error', e.message);
      return c.redirect(to);
    }
  };
}
function takeOld(c) {
  const o = c.session.old && c.session.oldPath === c.path ? c.session.old : {};
  delete c.session.old; delete c.session.oldPath;
  return o;
}

// Data URL gambar dari browser (sudah diperkecil di sisi klien).
function parseImage(dataUrl, maxBytes, label = 'Gambar') {
  if (!dataUrl) return null;
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) throw new Invalid(`${label} tidak valid. Gunakan file PNG/JPG/WEBP.`);
  if (m[2].length * 0.75 > maxBytes) throw new Invalid(`${label} terlalu besar (maks ${Math.round(maxBytes / 1024)} KB setelah diperkecil).`);
  return { mime: m[1], data: m[2] };
}
module.exports = { Invalid, need, str, safe, takeOld, parseImage, HttpError };
