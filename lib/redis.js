// Upstash Redis lewat REST API (tanpa dependensi). Dipakai untuk pembatas percobaan (login & pendaftaran gratis)
// yang berlaku di SEMUA instance serverless Vercel. Bila Redis belum diatur / gagal -> otomatis memakai memori lokal.
const URL_ = () => (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
const TOKEN = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const enabled = () => !!(URL_() && TOKEN());
const mem = new Map();   // cadangan: key -> { n, exp }

async function call(path, body) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 2000);
  try {
    const r = await fetch(URL_() + path, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN(), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    const j = await r.json();
    if (!r.ok) throw new Error(`Redis HTTP ${r.status}: ${(j && j.error) || ''}`);
    return j;
  } finally { clearTimeout(timer); }
}
async function cmd(...args) { const j = await call('', args); if (j.error) throw new Error(j.error); return j.result; }
async function ping() { return enabled() ? (await cmd('PING')) : null; }

const memGet = (k) => { const e = mem.get(k); if (!e || e.exp < Date.now()) { mem.delete(k); return null; } return e; };
// Jumlah percobaan saat ini untuk key
async function count(key) {
  if (enabled()) { try { return Number(await cmd('GET', 'rl:' + key)) || 0; } catch (e) { console.error('Redis count:', e.message); } }
  const e = memGet(key); return e ? e.n : 0;
}
// Tambah percobaan; jendela waktu dimulai pada percobaan pertama
async function incr(key, windowSec) {
  if (enabled()) {
    try { const n = Number(await cmd('INCR', 'rl:' + key)); if (n === 1) await cmd('EXPIRE', 'rl:' + key, windowSec); return n; } catch (e) { console.error('Redis incr:', e.message); }
  }
  const e = memGet(key) || { n: 0, exp: Date.now() + windowSec * 1000 }; e.n++; mem.set(key, e); return e.n;
}
async function reset(key) {
  if (enabled()) { try { await cmd('DEL', 'rl:' + key); } catch (e) { console.error('Redis del:', e.message); } }
  mem.delete(key);
}
module.exports = { enabled, ping, count, incr, reset, cmd };
