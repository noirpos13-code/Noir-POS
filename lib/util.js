const crypto = require('crypto');

const TZ_MS = (Number(process.env.TZ_OFFSET_HOURS) || 7) * 3600000; // WIB (UTC+7)
const pad = (n) => String(n).padStart(2, '0');

function rupiah(n) {
  n = Math.round(Number(n) || 0);
  const s = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (n < 0 ? '-Rp ' : 'Rp ') + s;
}
function numfmt(n) {
  n = Number(n) || 0;
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
const local = (ms) => new Date(Number(ms) + TZ_MS);
function ymd(ms) { const d = local(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
// Tanggal expired disimpan sebagai teks YYYY-MM-DD. Mengembalikan teks valid atau null; error bila format salah.
function parseExpiry(v) {
  v = String(v || '').trim();
  if (!v) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 2000 && +m[1] <= 2100 ? v : false;
}
const fmtYmd = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const addDaysYmd = (ymdStr, n) => { const [y, mo, d] = ymdStr.split('-').map(Number); return ymd(Date.UTC(y, mo - 1, d + n) - TZ_MS + 43200000); };
function fmtDate(ms) { const d = local(ms); return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`; }
function fmtTime(ms) { const d = local(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
function fmtDateTime(ms) { return `${fmtDate(ms)} ${fmtTime(ms)}`; }
function startOfDay(y, m, d) { return Date.UTC(y, m - 1, d) - TZ_MS; }

function toInt(v, def = NaN) {
  if (v === undefined || v === null || String(v).trim() === '') return def;
  const n = Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n) : def;
}
function toNum(v, def = NaN) {
  if (v === undefined || v === null || String(v).trim() === '') return def;
  const n = Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : def;
}

function normalizePhone(p) {
  let d = String(p || '').replace(/\D+/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return d;
}
function validPhone(p) {
  const d = normalizePhone(p);
  return d.length >= 10 && d.length <= 15;
}
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '')) && String(e).length <= 150;

function randomCode(len = 8) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (const b of crypto.randomBytes(len)) s += abc[b % abc.length];
  return s;
}
function randomPassword(len = 10) {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (const b of crypto.randomBytes(len)) s += abc[b % abc.length];
  return s;
}
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

module.exports = {
  TZ_MS, parseExpiry, addDaysYmd, fmtYmd, pad, rupiah, numfmt, ymd, fmtDate, fmtTime, fmtDateTime, startOfDay, local,
  toInt, toNum, normalizePhone, validPhone, validEmail, randomCode, randomPassword, HttpError,
};
