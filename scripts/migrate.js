// npm run migrate  -> membuat tabel + akun developer + paket contoh
require('../lib/env');
const db = require('../lib/db');
const S = require('../lib/services');
(async () => {
  await db.migrate();
  (await S.seed()).forEach((l) => console.log('•', l));
  console.log('Selesai.');
  await db.close();
})().catch((e) => { console.error(e); process.exit(1); });
