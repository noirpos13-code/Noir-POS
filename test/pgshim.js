// Pengganti modul "pg" KHUSUS PENGUJIAN: menjalankan query lewat psql ke PostgreSQL sungguhan
// agar dialek SQL aplikasi tervalidasi di PostgreSQL (tanpa perlu npm install).
const { spawn } = require('child_process');
const PSQL = process.env.PSQL_ARGS ? process.env.PSQL_ARGS.split(' ') : ['-h', '/tmp/pgtest', '-p', '5544', '-U', 'nobody', '-d', 'postgres'];
let proc, buf = '', errbuf = '', waiter = null, started = false;

function start() {
  if (started) return; started = true;
  proc = spawn('psql', [...PSQL, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=0'], { stdio: ['pipe', 'pipe', 'pipe'] });
  proc.stdout.on('data', (d) => { buf += d; check(); });
  proc.stderr.on('data', (d) => { errbuf += d; check(); });
}
function check() {
  if (!waiter) return;
  if (buf.includes('__END__\n') && errbuf.includes('__END__\n')) {
    const out = buf.split('__END__\n')[0], err = errbuf.split('__END__\n')[0];
    buf = ''; errbuf = ''; const w = waiter; waiter = null; w(out, err);
  }
}
const lit = (v) => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : "'" + String(v).replace(/'/g, "''") + "'";
function run(sql, params = []) {
  start();
  let s = sql.replace(/\$(\d+)/g, (_, n) => lit(params[+n - 1]));
  const wrap = /^\s*(select|with)\b/i.test(s) || /\breturning\b/i.test(s);
  if (wrap) s = `WITH __t AS (${s}) SELECT COALESCE(json_agg(__t),'[]'::json) FROM __t`;
  return new Promise((resolve, reject) => {
    waiter = (out, err) => {
      if (/ERROR:|FATAL:/.test(err)) return reject(new Error(err.trim().split('\n')[0] + ' | SQL: ' + sql.slice(0, 160)));
      if (!wrap) return resolve({ rows: [] });
      try { resolve({ rows: JSON.parse(out.trim()) }); } catch (e) { reject(new Error('parse: ' + out.slice(0, 200))); }
    };
    proc.stdin.write(s.replace(/\n/g, ' ') + ';\n\\echo __END__\n\\warn __END__\n');
  });
}
let lock = Promise.resolve();
const withLock = (fn) => { const p = lock.then(fn); lock = p.catch(() => {}); return p; };

class Pool {
  constructor() {}
  query(sql, params) { return withLock(() => run(sql, params)); }
  async connect() {
    let release; const held = new Promise((r) => { release = r; });
    await new Promise((ready) => { lock = lock.then(() => { ready(); return held; }); });
    return { query: (s, p) => run(s, p), release };
  }
  async end() { if (proc) proc.stdin.end(); }
}
module.exports = { Pool, types: { setTypeParser() {} } };
