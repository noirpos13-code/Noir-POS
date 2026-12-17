const crypto = require('crypto');

function secret() {
  const s = process.env.APP_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    throw new Error('APP_SECRET belum diisi (minimal 16 karakter acak). Atur di Environment Variables.');
  }
  return 'dev-only-secret-ubah-di-env-production';
}
const key = () => crypto.createHash('sha256').update(secret()).digest();

// ---- Password (scrypt, tanpa dependensi native) ----
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString('hex')}$${dk.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  try {
    const [alg, saltHex, hashHex] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(hashHex, 'hex');
    const dk = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), expected.length);
    return crypto.timingSafeEqual(dk, expected);
  } catch { return false; }
}

// ---- Cookie sesi terenkripsi (AES-256-GCM) ----
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
}
function unseal(token) {
  try {
    const buf = Buffer.from(String(token), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const token = (n = 24) => crypto.randomBytes(n).toString('base64url');

module.exports = { hashPassword, verifyPassword, seal, unseal, safeEqual, token };
