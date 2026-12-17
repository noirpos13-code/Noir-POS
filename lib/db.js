// Lapisan database: PostgreSQL (produksi/Vercel) atau SQLite bawaan Node 22 (pengembangan lokal & tes).
require('./env');
const path = require('path');

// Cari URL PostgreSQL dari environment. Integrasi Vercel Marketplace (Neon, dll.) memakai nama berbeda-beda
// (DATABASE_URL, POSTGRES_URL, STORAGE_URL, <PREFIX>_DATABASE_URL ...), jadi semua dikenali.
function findPostgresUrl(env = process.env) {
  const pref = ['DATABASE_URL', 'POSTGRES_URL', 'DB_URL', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL_UNPOOLED', 'POSTGRES_PRISMA_URL'];
  const isPgUrl = (v) => /^postgres(ql)?:\/\//i.test(String(v || '').trim());
  for (const k of pref) if (isPgUrl(env[k])) return { name: k, url: String(env[k]).trim() };
  for (const k of Object.keys(env).sort()) if (/(DATABASE|POSTGRES|PG|DB|STORAGE).*URL|^STORAGE_/i.test(k) && isPgUrl(env[k])) return { name: k, url: String(env[k]).trim() };
  return null;
}
const found = findPostgresUrl();
const rawUrl = found ? found.url : '';
const isPg = !!found;
const dbConfigError = !isPg && process.env.VERCEL
  ? 'DATABASE_URL (PostgreSQL) belum diisi. Di Vercel aplikasi ini wajib memakai PostgreSQL (mis. Neon): jalankan "vercel integration add neon". Upstash Redis dan Blob tidak bisa menggantikan database SQL.'
  : null;
let q, tx, close;

if (isPg) {
  const { Pool, types } = require('pg');
  types.setTypeParser(20, (v) => parseInt(v, 10));   // BIGINT -> number
  types.setTypeParser(1700, (v) => parseFloat(v));   // NUMERIC -> number
  const local = /@(localhost|127\.0\.0\.1)/.test(rawUrl) || /sslmode=disable/.test(rawUrl);
  const url = rawUrl.replace(/([?&])(sslmode|channel_binding)=[^&]*&?/g, '$1').replace(/[?&]$/, '');
  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.DB_POOL_MAX) || 3,
    idleTimeoutMillis: 10000,
    ssl: local ? undefined : { rejectUnauthorized: false },
  });
  q = async (sql, params = []) => (await pool.query(sql, params)).rows;
  tx = async (fn) => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn({ q: async (s, p = []) => (await c.query(s, p)).rows });
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { c.release(); }
  };
  close = () => pool.end();
} else {
  if (dbConfigError) {   // jangan crash saat di-import: error baru dilempar saat dipakai, supaya bisa ditampilkan jelas
    const fail = async () => { throw new Error(dbConfigError); };
    q = fail; tx = fail; close = async () => {};
  } else {
  const { DatabaseSync } = require('node:sqlite');
  const file = process.env.SQLITE_FILE || path.join(__dirname, '..', 'data.sqlite');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;');
  const conv = (sql) => sql.replace(/\$(\d+)/g, '?$1');
  const norm = (p) => p.map((x) => (x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x));
  const exec = (sql, params = []) => {
    const st = db.prepare(conv(sql));
    if (/^\s*(select|with|pragma)\b/i.test(sql) || /\breturning\b/i.test(sql)) return st.all(...norm(params)).map((r) => ({ ...r }));
    st.run(...norm(params));
    return [];
  };
  let lock = Promise.resolve();
  q = async (sql, params) => exec(sql, params);
  tx = (fn) => {
    const run = lock.then(async () => {
      db.exec('BEGIN');
      try {
        const r = await fn({ q: async (s, p) => exec(s, p) });
        db.exec('COMMIT');
        return r;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    });
    lock = run.catch(() => {});
    return run;
  };
  close = () => db.close();
  }
}

const one = async (sql, params) => (await q(sql, params))[0] || null;
const forUpdate = isPg ? ' FOR UPDATE' : '';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS plans (
    id {PK}, name TEXT NOT NULL, description TEXT, duration_days INTEGER NOT NULL,
    price BIGINT NOT NULL, max_cashiers INTEGER NOT NULL DEFAULT 3,
    is_active SMALLINT NOT NULL DEFAULT 1, created_at BIGINT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'paid', lifetime SMALLINT NOT NULL DEFAULT 0,
    max_admins INTEGER NOT NULL DEFAULT 0, max_products INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS stores (
    id {PK}, name TEXT NOT NULL, address TEXT, phone TEXT, logo_data TEXT, logo_mime TEXT,
    instagram TEXT, facebook TEXT, tiktok TEXT, whatsapp TEXT, website TEXT, footer_note TEXT,
    paper TEXT NOT NULL DEFAULT '80', auto_print SMALLINT NOT NULL DEFAULT 1,
    plan_id INTEGER, expires_at BIGINT, is_active SMALLINT NOT NULL DEFAULT 1, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (
    id {PK}, store_id INTEGER, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT,
    password TEXT NOT NULL, role TEXT NOT NULL, is_active SMALLINT NOT NULL DEFAULT 1, created_at BIGINT NOT NULL,
    last_login_at BIGINT, last_seen_at BIGINT)`,
  `CREATE TABLE IF NOT EXISTS orders (
    id {PK}, code TEXT NOT NULL UNIQUE, type TEXT NOT NULL DEFAULT 'new', plan_id INTEGER NOT NULL, store_id INTEGER,
    customer_name TEXT NOT NULL, store_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL,
    price BIGINT NOT NULL, unique_code INTEGER NOT NULL DEFAULT 0, total BIGINT NOT NULL,
    proof_data TEXT, proof_mime TEXT, status TEXT NOT NULL DEFAULT 'pending', note TEXT,
    paid_at BIGINT, created_at BIGINT NOT NULL, pay_method TEXT, pay_detail TEXT)`,
  `CREATE TABLE IF NOT EXISTS password_requests (
    id {PK}, user_id INTEGER NOT NULL, new_password TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    handled_at BIGINT, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS products (
    id {PK}, store_id INTEGER NOT NULL, sku TEXT, name TEXT NOT NULL, category TEXT, unit TEXT NOT NULL DEFAULT 'pcs',
    cost_price BIGINT NOT NULL DEFAULT 0, margin_percent DOUBLE PRECISION NOT NULL DEFAULT 0,
    sell_price BIGINT NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0, min_stock INTEGER NOT NULL DEFAULT 0,
    image_data TEXT, image_mime TEXT, is_active SMALLINT NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, barcode TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS products_store_sku ON products (store_id, sku)`,
  `CREATE INDEX IF NOT EXISTS products_store ON products (store_id)`,
  `CREATE TABLE IF NOT EXISTS stock_movements (
    id {PK}, store_id INTEGER NOT NULL, product_id INTEGER NOT NULL, user_id INTEGER, type TEXT NOT NULL,
    qty INTEGER NOT NULL, balance INTEGER, note TEXT, created_at BIGINT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS stock_store ON stock_movements (store_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS sales (
    id {PK}, store_id INTEGER NOT NULL, user_id INTEGER, invoice_no TEXT NOT NULL, customer_name TEXT,
    subtotal BIGINT NOT NULL, discount_type TEXT NOT NULL DEFAULT 'none', discount_value DOUBLE PRECISION NOT NULL DEFAULT 0,
    discount_amount BIGINT NOT NULL DEFAULT 0, total BIGINT NOT NULL, total_cost BIGINT NOT NULL DEFAULT 0,
    profit BIGINT NOT NULL DEFAULT 0, paid BIGINT NOT NULL DEFAULT 0, change_amount BIGINT NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'tunai', note TEXT, created_at BIGINT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS sales_store_invoice ON sales (store_id, invoice_no)`,
  `CREATE INDEX IF NOT EXISTS sales_store_date ON sales (store_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS sale_items (
    id {PK}, sale_id INTEGER NOT NULL, product_id INTEGER, name TEXT NOT NULL, qty INTEGER NOT NULL,
    price BIGINT NOT NULL, cost BIGINT NOT NULL DEFAULT 0, subtotal BIGINT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sale_items_sale ON sale_items (sale_id)`,
  `CREATE TABLE IF NOT EXISTS bank_accounts (
    id {PK}, bank TEXT NOT NULL, account_no TEXT NOT NULL, account_name TEXT NOT NULL,
    is_active SMALLINT NOT NULL DEFAULT 1, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS dev_expenses (
    id {PK}, name TEXT NOT NULL, amount BIGINT NOT NULL, spent_at BIGINT NOT NULL, note TEXT, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS stock_opnames (
    id {PK}, store_id INTEGER NOT NULL, user_id INTEGER, code TEXT NOT NULL, note TEXT,
    item_count INTEGER NOT NULL DEFAULT 0, diff_items INTEGER NOT NULL DEFAULT 0,
    loss_value BIGINT NOT NULL DEFAULT 0, gain_value BIGINT NOT NULL DEFAULT 0, net_value BIGINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS opname_store_code ON stock_opnames (store_id, code)`,
  `CREATE INDEX IF NOT EXISTS opname_store_date ON stock_opnames (store_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS stock_opname_items (
    id {PK}, opname_id INTEGER NOT NULL, product_id INTEGER, name TEXT NOT NULL, unit TEXT,
    system_qty INTEGER NOT NULL, counted_qty INTEGER NOT NULL, diff_qty INTEGER NOT NULL,
    cost BIGINT NOT NULL DEFAULT 0, diff_value BIGINT NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS opname_items_op ON stock_opname_items (opname_id)`,
  // Stok per tanggal expired: satu baris per (produk, tanggal expired). expiry_date '' = tanpa expired.
  `CREATE TABLE IF NOT EXISTS stock_batches (
    id {PK}, store_id INTEGER NOT NULL, product_id INTEGER NOT NULL, expiry_date TEXT NOT NULL DEFAULT '',
    qty INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS batches_prod_exp ON stock_batches (product_id, expiry_date)`,
  `CREATE INDEX IF NOT EXISTS batches_store_exp ON stock_batches (store_id, expiry_date)`,
  // batch yang terpakai tiap penjualan (agar pembatalan mengembalikan stok ke tanggal expired yang sama)
  `CREATE TABLE IF NOT EXISTS sale_item_batches (
    id {PK}, sale_id INTEGER NOT NULL, product_id INTEGER NOT NULL, expiry_date TEXT NOT NULL DEFAULT '', qty INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sib_sale ON sale_item_batches (sale_id)`,
];

// Kolom baru untuk database yang sudah ada (versi sebelumnya). Aman dijalankan berulang.
const NEW_COLUMNS = [
  ['plans', 'kind', "TEXT NOT NULL DEFAULT 'paid'"], ['plans', 'lifetime', 'SMALLINT NOT NULL DEFAULT 0'],
  ['plans', 'max_admins', 'INTEGER NOT NULL DEFAULT 0'], ['plans', 'max_products', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'last_login_at', 'BIGINT'], ['users', 'last_seen_at', 'BIGINT'],
  ['orders', 'pay_method', 'TEXT'], ['orders', 'pay_detail', 'TEXT'],
  ['products', 'barcode', 'TEXT'], ['products', 'expiry_date', 'TEXT'], ['stock_movements', 'expiry_date', 'TEXT'], ['stock_opname_items', 'expiry_date', "TEXT NOT NULL DEFAULT ''"],
];
const AFTER_COLUMNS = [
  `CREATE UNIQUE INDEX IF NOT EXISTS products_store_barcode ON products (store_id, barcode)`,
  `CREATE INDEX IF NOT EXISTS users_seen ON users (last_seen_at)`,
];

async function addColumn(table, col, ddl) {
  if (isPg) { await q(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${ddl}`); return; }
  const cols = await q(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === col)) await q(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
}

async function migrate() {
  const pk = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  for (const s of SCHEMA) await q(s.replace('{PK}', pk));
  for (const [t, c, d] of NEW_COLUMNS) await addColumn(t, c, d);
  for (const s of AFTER_COLUMNS) await q(s);
  // Data lama (sebelum stok per tanggal expired): jadikan stok tiap produk satu batch dengan tanggal expired produknya.
  await q(`INSERT INTO stock_batches (store_id,product_id,expiry_date,qty,created_at,updated_at)
    SELECT p.store_id,p.id,COALESCE(p.expiry_date,''),p.stock,p.created_at,p.updated_at FROM products p
    WHERE p.stock>0 AND NOT EXISTS (SELECT 1 FROM stock_batches b WHERE b.product_id=p.id)`);
}

module.exports = { q, one, tx, close, migrate, isPg, forUpdate, findPostgresUrl, dbConfigError, dbEnvName: found ? found.name : null };
