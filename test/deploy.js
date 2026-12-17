// Uji konfigurasi deploy: deteksi database, halaman diagnosa, Redis (Upstash REST), Vercel Blob. Jalankan: node test/deploy.js
process.env.SQLITE_FILE = ':memory:'; process.env.APP_SECRET = 'test-secret-1234567890abcdef';
delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.DB_URL; delete process.env.VERCEL;
for (const k of Object.keys(process.env)) if (/^(KV_|UPSTASH_|BLOB_)/.test(k)) delete process.env[k];
const http = require('http'); const assert = require('assert');
let n = 0;
const ok = (name, cond, extra) => { n++; if (!cond) { console.log('✗ GAGAL:', name, extra !== undefined ? extra : ''); throw new Error(name); } else console.log('✓', name); };
const res = () => { const r = { headers: {}, statusCode: 200, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b || ''; } }; return r; };

(async () => {
  // ---- deteksi URL PostgreSQL dari berbagai nama variabel (Vercel Marketplace / Neon / prefix kustom)
  const { findPostgresUrl } = require('../lib/db');
  const U1 = 'postgresql://u:p@ep-1.neon.tech/db?sslmode=require';
  ok('DATABASE_URL terbaca', findPostgresUrl({ DATABASE_URL: U1 }).name === 'DATABASE_URL');
  ok('POSTGRES_URL terbaca', findPostgresUrl({ POSTGRES_URL: U1 }).url === U1);
  ok('prefix kustom (STORAGE_DATABASE_URL) terbaca', findPostgresUrl({ STORAGE_DATABASE_URL: U1 }).name === 'STORAGE_DATABASE_URL');
  ok('STORAGE_URL terbaca', findPostgresUrl({ STORAGE_URL: U1 }).url === U1);
  ok('URL non-postgres diabaikan (Redis/Blob tidak dianggap database)', findPostgresUrl({ KV_URL: 'rediss://x', REDIS_URL: 'redis://y', DATABASE_URL: 'mysql://z', BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_x' }) === null);
  ok('DATABASE_URL diprioritaskan', findPostgresUrl({ POSTGRES_URL_NON_POOLING: 'postgres://a@b/c', DATABASE_URL: U1 }).name === 'DATABASE_URL');

  // ---- Vercel tanpa database: tidak crash saat import, tampil halaman penjelasan (bukan 500 kosong)
  const { spawnSync } = require('child_process');
  const sub = (code, env) => spawnSync(process.execPath, ['-e', code], { cwd: __dirname + '/..', env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  let o = sub(`const db=require('./lib/db');console.log('IMPORT_OK',db.isPg);db.q('SELECT 1').catch(e=>console.log('ERR',e.message))`, { VERCEL: '1', APP_SECRET: 'x'.repeat(20) });
  ok('Vercel tanpa DATABASE_URL: import tidak crash', o.stdout.includes('IMPORT_OK false') && o.stdout.includes('wajib memakai PostgreSQL'), o.stdout + o.stderr);
  o = sub(`
    const h=require('./api/index.js');
    const mk=(url)=>({req:{url},res:{h:{},statusCode:200,body:'',setHeader(k,v){this.h[k.toLowerCase()]=v},end(b){this.body=b||''}}});
    (async()=>{
      let a=mk('/'); await h(a.req,a.res); console.log('S1',a.res.statusCode, /Konfigurasi deploy belum lengkap/.test(a.res.body), /DATABASE_URL/.test(a.res.body), /APP_SECRET/.test(a.res.body), /vercel integration add neon/.test(a.res.body));
      let b=mk('/healthz'); await h(b.req,b.res); const j=JSON.parse(b.res.body); console.log('S2',b.res.statusCode,j.ok,j.checks.DATABASE_URL,j.checks.APP_SECRET);
    })()`, { VERCEL: '1' });
  const s1 = /S1 503 true true true true/.test(o.stdout), s2 = /S2 503 false false false/.test(o.stdout);
  ok('tanpa konfigurasi: halaman penjelasan 503 (bukan 500 kosong) + saran perintah', s1, o.stdout + o.stderr);
  ok('/healthz melaporkan konfigurasi yang kurang', s2, o.stdout);
  o = sub(`const h=require('./api/index.js');const r={h:{},statusCode:200,body:'',setHeader(k,v){this.h[k]=v},end(b){this.body=b||''}};
    (async()=>{await h({url:'/healthz'},r);const j=JSON.parse(r.body);console.log('H',r.statusCode,j.ok,j.db.ok,j.db.engine,j.checks.APP_SECRET)})()`, { APP_SECRET: 'x'.repeat(20), SQLITE_FILE: ':memory:' });
  ok('/healthz sehat bila database & kunci siap', /H 200 true true sqlite true/.test(o.stdout), o.stdout + o.stderr);
  o = sub(`const h=require('./api/index.js');const r={h:{},statusCode:200,body:'',setHeader(k,v){this.h[k]=v},end(b){this.body=b||''}};
    (async()=>{await h({url:'/healthz'},r);console.log(r.body.includes('secret-nilai-rahasia')||r.body.includes('postgres://'))})()`, { APP_SECRET: 'secret-nilai-rahasia-1234', DATABASE_URL: 'postgres://user:pass@127.0.0.1:1/x', DB_POOL_MAX: '1' });
  ok('/healthz tidak membocorkan rahasia / URL database', o.stdout.trim() === 'false', o.stdout + o.stderr);

  // ---- Redis (Upstash REST) dengan server tiruan
  const RL = require('../lib/redis');
  ok('Redis nonaktif tanpa env -> memori lokal', RL.enabled() === false);
  await RL.incr('t1', 60); await RL.incr('t1', 60); ok('pembatas memori lokal menghitung', (await RL.count('t1')) === 2);
  await RL.reset('t1'); ok('pembatas memori lokal reset', (await RL.count('t1')) === 0);
  const store = new Map(), seen = []; let fail = false;
  const srv = http.createServer((q, s) => { let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => {
    if (fail) { s.statusCode = 500; return s.end('{"error":"boom"}'); }
    if (q.headers.authorization !== 'Bearer tok123') { s.statusCode = 401; return s.end('{"error":"unauthorized"}'); }
    const [c, k, v] = JSON.parse(b); seen.push(c); let r = null;
    if (c === 'PING') r = 'PONG'; else if (c === 'GET') r = store.has(k) ? String(store.get(k)) : null;
    else if (c === 'INCR') { store.set(k, (Number(store.get(k)) || 0) + 1); r = store.get(k); } else if (c === 'EXPIRE') r = 1; else if (c === 'DEL') { store.delete(k); r = 1; }
    s.setHeader('Content-Type', 'application/json'); s.end(JSON.stringify({ result: r })); }); });
  await new Promise((r) => srv.listen(0, r));
  process.env.KV_REST_API_URL = 'http://127.0.0.1:' + srv.address().port; process.env.KV_REST_API_TOKEN = 'tok123';
  ok('Redis aktif dari KV_REST_API_URL/TOKEN (nama dari Vercel Marketplace)', RL.enabled() === true && (await RL.ping()) === 'PONG');
  await RL.incr('login:1.2.3.4|a@b.c', 600); await RL.incr('login:1.2.3.4|a@b.c', 600);
  ok('percobaan tersimpan di Redis (dibagi antar instance)', (await RL.count('login:1.2.3.4|a@b.c')) === 2 && store.get('rl:login:1.2.3.4|a@b.c') === 2 && seen.includes('EXPIRE'));
  await RL.reset('login:1.2.3.4|a@b.c'); ok('reset menghapus key di Redis', !store.has('rl:login:1.2.3.4|a@b.c'));
  fail = true; ok('Redis error -> otomatis memakai memori lokal (tidak 500)', (await RL.incr('z', 60)) === 1 && (await RL.count('z')) === 1);
  fail = false; process.env.KV_REST_API_TOKEN = 'salah'; ok('token Redis salah -> fallback, tidak crash', (await RL.count('q')) === 0);
  process.env.UPSTASH_REDIS_REST_URL = process.env.KV_REST_API_URL; process.env.UPSTASH_REDIS_REST_TOKEN = 'tok123'; ok('nama UPSTASH_REDIS_REST_* juga dikenali', (await RL.ping()) === 'PONG');
  srv.close();

  // ---- Vercel Blob dengan SDK tiruan
  const ST = require('../lib/storage'); const blobs = new Map(); let putFail = false; const calls = [];
  ST._setClient({
    put: async (p, body, opt) => { calls.push(['put', p, opt]); if (putFail) throw new Error('403 forbidden'); const url = 'https://abc.private.blob.vercel-storage.com/' + p.replace(/\.(\w+)$/, '-RND.$1'); blobs.set(url, Buffer.from(body)); return { url, pathname: p }; },
    get: async (u, opt) => { calls.push(['get', u, opt]); return blobs.has(u) ? { stream: new Response(blobs.get(u)).body } : null; },
    del: async (u) => { calls.push(['del', u]); blobs.delete(u); },
  });
  const img = { mime: 'image/png', data: Buffer.from('PNGDATA').toString('base64') };
  ok('Blob nonaktif tanpa token: simpan di database (base64)', (await ST.pack('product', 1, img)) === img.data && (await ST.unpack(img.data)).toString() === 'PNGDATA');
  process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_x';
  const v = await ST.pack('product', 7, img);
  ok('Blob aktif: gambar diunggah, kolom berisi referensi blob:', ST.isBlob(v) && v.startsWith('blob:https://abc.private.blob.vercel-storage.com/kasirku/product/7') && blobs.size === 1);
  ok('put memakai access private + random suffix + content-type', calls[0][2].access === 'private' && calls[0][2].addRandomSuffix === true && calls[0][2].contentType === 'image/png');
  ok('unpack membaca kembali dari Blob', (await ST.unpack(v)).toString() === 'PNGDATA');
  ok('gambar lama (base64 di database) tetap terbaca saat Blob aktif', (await ST.unpack(img.data)).toString() === 'PNGDATA');
  await ST.remove(v); ok('remove menghapus file lama dari Blob', blobs.size === 0 && calls.some((c) => c[0] === 'del'));
  putFail = true; const fb = await ST.pack('logo', 1, img); ok('Blob gagal -> otomatis simpan di database (upload tidak error)', fb === img.data);
  putFail = false; ST._setClient({ get: async () => { throw new Error('down'); } }); ok('Blob gagal dibaca -> null (404), bukan crash', (await ST.unpack('blob:https://x/y')) === null);
  process.env.BLOB_ACCESS = 'public'; ok('BLOB_ACCESS=public dikenali', ST.access() === 'public');
  delete process.env.BLOB_READ_WRITE_TOKEN; process.env.BLOB_STORE_ID = 'store_abc'; ok('store terhubung (BLOB_STORE_ID, autentikasi OIDC) juga mengaktifkan Blob', ST.enabled() === true);
  console.log(`\nSEMUA ${n} PENGUJIAN DEPLOY LULUS`);
  process.exit(0);
})().catch((e) => { console.error('TEST ERROR:', e.message); process.exit(1); });
