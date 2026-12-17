// Entry point Vercel (Node.js serverless function).
// Dibuat tahan banting: kekurangan konfigurasi tampil sebagai halaman penjelasan (bukan "500" kosong),
// dan /healthz menampilkan status konfigurasi tanpa membuka rahasia.
const diag = require('../lib/diag');

let app, db, S, ready;
module.exports = async (req, res) => {
  const path = String(req.url || '/').split('?')[0];
  if (path === '/healthz') return diag.health(req, res);
  if (diag.critical().length) return diag.configPage(res);
  try {
    app = app || require('../routes'); db = db || require('../lib/db'); S = S || require('../lib/services');
    // Migrasi otomatis & idempotent sekali per cold start (aman dijalankan berulang)
    ready = ready || db.migrate().then(() => S.seed()).catch((e) => { ready = null; throw e; });
    await ready;
  } catch (e) {
    console.error('Init error', e);
    return diag.errorPage(res, e);
  }
  return app.handle(req, res);
};
