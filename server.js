// Server lokal: node server.js  (default http://localhost:3000)
const http = require('http');
require('./lib/env');
const db = require('./lib/db');
const app = require('./routes');
const S = require('./lib/services');

(async () => {
  if (!db.isPg) { await db.migrate(); await S.seed(); } // SQLite lokal: otomatis siap pakai
  const port = Number(process.env.PORT) || 3000;
  http.createServer((req, res) => app.handle(req, res)).listen(port, () => {
    console.log(`KasirKu berjalan di http://localhost:${port}  (database: ${db.isPg ? 'PostgreSQL' : 'SQLite lokal'})`);
    if (!db.isPg) console.log(`Login developer: ${process.env.DEV_EMAIL || 'developer@kasir.test'} / ${process.env.DEV_PASSWORD || 'Developer#12345'}`);
  });
})().catch((e) => { console.error(e); process.exit(1); });
