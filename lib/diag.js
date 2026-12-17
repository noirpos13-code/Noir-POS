// Diagnosa konfigurasi & kesehatan untuk deploy (Vercel). Tidak pernah menampilkan nilai rahasia.
require('./env');
const db = require('./db');
const redis = require('./redis');
const storage = require('./storage');

const clean = (m) => String(m || '').replace(/postgres(ql)?:\/\/\S+/gi, '[url]').replace(/(token|password|secret)=\S+/gi, '$1=[hidden]').slice(0, 300);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function checks(env = process.env) {
  const hasSecret = String(env.APP_SECRET || '').length >= 16;
  const pg = db.findPostgresUrl(env);
  return [
    { key: 'APP_SECRET', ok: hasSecret, required: true, label: 'Kunci rahasia sesi (APP_SECRET, min. 16 karakter)',
      fix: 'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"  lalu  vercel env add APP_SECRET production' },
    { key: 'DATABASE_URL', ok: !!pg || !db.dbConfigError, required: true, label: 'Database PostgreSQL (DATABASE_URL / POSTGRES_URL)' + (pg ? ` — terbaca dari ${pg.name}` : !db.dbConfigError ? ' — memakai SQLite lokal (hanya pengembangan)' : ''),
      fix: 'vercel integration add neon   (lalu redeploy: vercel --prod)' },
    { key: 'DEV_EMAIL', ok: !!(env.DEV_EMAIL && env.DEV_PASSWORD), required: false, label: 'Akun developer (DEV_EMAIL & DEV_PASSWORD)',
      fix: 'vercel env add DEV_EMAIL production  &&  vercel env add DEV_PASSWORD production' },
    { key: 'REDIS', ok: redis.enabled(), required: false, label: 'Upstash Redis (pembatas percobaan login) — opsional', fix: 'vercel integration add upstash' },
    { key: 'BLOB', ok: storage.enabled(), required: false, label: `Vercel Blob (gambar produk/logo/QRIS)${storage.enabled() ? ' — akses ' + storage.access() : ''} — opsional`, fix: 'vercel blob create-store kasirku-media --access private' },
  ];
}
const critical = (env) => checks(env).filter((c) => c.required && !c.ok);

function html(res, status, title, body) {
  res.statusCode = status; res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
  res.end(`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:30px auto;padding:0 16px;color:#1c2433;background:#f4f6fa}code,pre{background:#eef1f6;border-radius:6px;padding:2px 6px;font-size:13px}pre{padding:10px;overflow:auto}
.card{background:#fff;border:1px solid #e3e8ef;border-radius:12px;padding:18px;margin-bottom:14px}.ok{color:#12805c}.no{color:#b42318}@media(prefers-color-scheme:dark){body{background:#0f141c;color:#e8edf5}.card{background:#171e29;border-color:#2a3445}code,pre{background:#222b3a}}</style></head><body>${body}</body></html>`);
}
function list(items) {
  return items.map((c) => `<li><b class="${c.ok ? 'ok' : 'no'}">${c.ok ? '✓' : c.required ? '✗' : '○'}</b> ${esc(c.label)}${c.ok ? '' : `<br><code>${esc(c.fix)}</code>`}</li>`).join('');
}
function configPage(res, env) {
  const all = checks(env);
  html(res, 503, 'Konfigurasi belum lengkap', `<div class="card"><h1>Konfigurasi deploy belum lengkap</h1>
  <p>Aplikasi tidak bisa berjalan karena pengaturan wajib di bawah belum ada. Ini yang sebelumnya tampil sebagai <b>error 500</b>.</p><ul style="padding-left:18px">${list(all)}</ul>
  <p><b>Catatan:</b> data toko (produk, penjualan, stok, akun) disimpan di <b>PostgreSQL</b>. Upstash Redis dan Vercel Blob hanya pelengkap (pembatas login &amp; gambar) dan tidak bisa menggantikan database SQL.</p>
  <p>Setelah menambahkan, deploy ulang: <code>vercel --prod</code>. Panduan lengkap: file <code>DEPLOY-VERCEL.md</code>. Cek status kapan saja di <code>/healthz</code>.</p></div>`);
}
function errorPage(res, err) {
  html(res, 503, 'Database belum siap', `<div class="card"><h1>Database belum siap</h1><p>Aplikasi tidak bisa terhubung / menyiapkan database.</p><pre>${esc(clean(err && err.message))}</pre>
  <ul><li>Pastikan <code>DATABASE_URL</code> benar dan database Neon aktif (database gratis bisa "tertidur", coba muat ulang).</li><li>Cek log: <code>vercel logs --prod</code></li><li>Status: <code>/healthz</code></li></ul></div>`);
}
async function health(req, res) {
  const out = { ok: false, checks: {}, db: null, redis: null, blob: { enabled: storage.enabled(), access: storage.enabled() ? storage.access() : null }, time: new Date().toISOString() };
  for (const c of checks()) out.checks[c.key] = c.ok;
  if (out.checks.DATABASE_URL) {
    try { await db.q('SELECT 1 AS ok'); out.db = { ok: true, engine: db.isPg ? 'postgres' : 'sqlite', from: db.dbEnvName }; } catch (e) { out.db = { ok: false, error: clean(e.message) }; }
  } else out.db = { ok: false, error: 'DATABASE_URL belum diisi' };
  if (redis.enabled()) { try { out.redis = { ok: (await redis.ping()) === 'PONG' }; } catch (e) { out.redis = { ok: false, error: clean(e.message) }; } } else out.redis = { ok: false, enabled: false };
  out.ok = !!(out.checks.APP_SECRET && out.db && out.db.ok);
  res.statusCode = out.ok ? 200 : 503; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(out, null, 2));
}
module.exports = { checks, critical, configPage, errorPage, health, clean };
