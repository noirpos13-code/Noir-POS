const db = require('./db');
const { hashPassword } = require('./security');
const { notify } = require('./notify');
const U = require('./util');

const now = () => Date.now();

// ---------- Pengaturan global (developer) ----------
async function getSetting(name, def = null) {
  const r = await db.one('SELECT value FROM settings WHERE name=$1', [name]);
  return r && r.value !== null && r.value !== undefined ? r.value : def;
}
async function setSetting(name, value) {
  await db.q('INSERT INTO settings (name, value) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET value=EXCLUDED.value', [name, value]);
}

// ---------- Seed ----------
async function seedDemoPlans(log) {
  if (!(await getSetting('seeded_demo'))) {      // paket demo gratis 3 & 7 hari (dibuat sekali; boleh diubah/hapus developer)
    await setSetting('seeded_demo', '1');
    if (!(await db.one("SELECT id FROM plans WHERE kind='demo' LIMIT 1"))) {
      for (const d of [3, 7]) await db.q("INSERT INTO plans (name,description,duration_days,price,max_cashiers,max_admins,max_products,is_active,created_at,kind,lifetime) VALUES ($1,$2,$3,0,1,1,0,1,$4,'demo',0)", [`Demo Gratis ${d} Hari`, `Coba semua fitur gratis selama ${d} hari`, d, now()]);
      log.push('Paket demo gratis 3 & 7 hari dibuat.');
    }
  }
}

async function seed() {
  const log = [];
  const email = (process.env.DEV_EMAIL || 'developer@kasir.test').toLowerCase();
  const pw = process.env.DEV_PASSWORD || 'Developer#12345';
  if (!(await db.one('SELECT id FROM users WHERE email=$1', [email]))) {
    await db.q('INSERT INTO users (store_id,name,email,phone,password,role,is_active,created_at) VALUES (NULL,$1,$2,NULL,$3,$4,1,$5)',
      [process.env.DEV_NAME || 'Developer', email, hashPassword(pw), 'developer', now()]);
    log.push('Akun developer dibuat: ' + email);
  } else log.push('Akun developer sudah ada: ' + email);
  if (await getSetting('seeded')) { await seedDemoPlans(log); return log; }   // data awal (paket contoh/demo) hanya dibuat sekali
  await setSetting('seeded', '1');
  const n = (await db.one('SELECT COUNT(*) AS n FROM plans')).n;
  if (!n) {
    const plans = [['Langganan 1 Bulan', 'Akses penuh 30 hari', 30, 100000, 3], ['Langganan 6 Bulan', 'Hemat, akses penuh 180 hari', 180, 540000, 5], ['Langganan 1 Tahun', 'Paling hemat, akses penuh 365 hari', 365, 960000, 10]];
    for (const p of plans) await db.q('INSERT INTO plans (name,description,duration_days,price,max_cashiers,max_admins,is_active,created_at) VALUES ($1,$2,$3,$4,$5,2,1,$6)', [...p, now()]);
    log.push('Paket contoh dibuat (ubah harganya di panel developer).');
  }
  if (process.env.SEED_DEMO === 'true' && !(await db.one("SELECT id FROM users WHERE email='demo@toko.test'"))) {
    const plan = await db.one('SELECT id FROM plans ORDER BY id LIMIT 1');
    const [st] = await db.q('INSERT INTO stores (name,address,phone,footer_note,paper,plan_id,expires_at,is_active,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8) RETURNING id',
      ['Toko Demo', 'Jl. Contoh No. 1', '081234567890', 'Terima kasih atas kunjungan Anda', '80', plan.id, now() + 30 * 86400000, now()]);
    await db.q('INSERT INTO users (store_id,name,email,phone,password,role,is_active,created_at) VALUES ($1,$2,$3,$4,$5,$6,1,$7)', [st.id, 'Pemilik Demo', 'demo@toko.test', '081234567890', hashPassword('demo12345'), 'owner', now()]);
    const prods = [['Kopi Susu', 'Minuman', 'gelas', 8000, 40, 100], ['Teh Manis', 'Minuman', 'gelas', 3000, 66.67, 100], ['Roti Bakar', 'Makanan', 'porsi', 9000, 55.56, 50], ['Mie Instan', 'Makanan', 'bungkus', 2800, 25, 200]];
    for (const [name, cat, unit, cost, margin, stock] of prods) {
      const sell = Math.round(cost * (1 + margin / 100));
      const [np] = await db.q('INSERT INTO products (store_id,name,category,unit,cost_price,margin_percent,sell_price,stock,min_stock,is_active,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,5,1,$9,$9) RETURNING id', [st.id, name, cat, unit, cost, margin, sell, stock, now()]);
      await db.q("INSERT INTO stock_batches (store_id,product_id,expiry_date,qty,created_at,updated_at) VALUES ($1,$2,'',$3,$4,$4)", [st.id, np.id, stock, now()]);
    }
    log.push('Data demo dibuat: demo@toko.test / demo12345');
  }
  await seedDemoPlans(log);
  return log;
}

// ---------- Pesanan langganan ----------
const expText = (ms) => (ms ? U.fmtDate(ms) : 'Seumur hidup');
function credentialsMessage({ name, storeName, email, password, expiresAt, base, free }) {
  const intro = free ? `Akun untuk toko "${storeName}" sudah dibuat. Selamat mencoba!` : `Pembayaran langganan untuk toko "${storeName}" sudah dikonfirmasi. Akun kasir Anda aktif.`;
  return `Halo ${name},\n\n${intro}\n\nLogin: ${base}/login\nEmail: ${email}\nPassword: ${password}\nAktif sampai: ${expText(expiresAt)}\n\nCatatan: password pemilik hanya bisa diubah lewat menu "Password" dengan persetujuan developer.`;
}

async function createOrder(o) {
  const code = 'ORD-' + U.randomCode(8);
  const [row] = await db.q(
    `INSERT INTO orders (code,type,plan_id,store_id,customer_name,store_name,email,phone,price,unique_code,total,status,created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [code, o.type || 'new', o.plan_id, o.store_id || null, o.customer_name, o.store_name, o.email, o.phone, o.price, o.unique_code || 0, o.price + (o.unique_code || 0), o.status || 'pending', now()]);
  return { id: row.id, code };
}

// Menyetujui pesanan: buat toko + akun pemilik (pesanan baru) atau perpanjang masa aktif (renew).
async function activateOrder(orderId, base) {
  let password = null;
  const result = await db.tx(async (t) => {
    const o = (await t.q('SELECT * FROM orders WHERE id=$1' + db.forUpdate, [orderId]))[0];
    if (!o) throw new U.HttpError(404, 'Pesanan tidak ditemukan.');
    if (o.status === 'paid') throw new U.HttpError(409, 'Pesanan ini sudah disetujui sebelumnya.');
    const plan = (await t.q('SELECT * FROM plans WHERE id=$1', [o.plan_id]))[0];
    if (!plan) throw new U.HttpError(400, 'Paket pesanan sudah tidak ada.');
    let store, user = null;
    if (o.type === 'renew') {
      store = (await t.q('SELECT * FROM stores WHERE id=$1', [o.store_id]))[0];
      if (!store) throw new U.HttpError(400, 'Toko tidak ditemukan.');
      const baseTime = store.expires_at && store.expires_at > now() ? store.expires_at : now();
      const exp = plan.lifetime ? null : baseTime + plan.duration_days * 86400000;
      await t.q('UPDATE stores SET expires_at=$1, plan_id=$2, is_active=1 WHERE id=$3', [exp, plan.id, store.id]);
      store.expires_at = exp;
      user = (await t.q("SELECT * FROM users WHERE store_id=$1 AND role='owner' ORDER BY id LIMIT 1", [store.id]))[0] || null;
    } else {
      if ((await t.q('SELECT id FROM users WHERE email=$1', [o.email.toLowerCase()]))[0]) throw new U.HttpError(409, 'Email ' + o.email + ' sudah terdaftar sebagai akun lain.');
      const exp = plan.lifetime ? null : now() + plan.duration_days * 86400000;
      [store] = await t.q('INSERT INTO stores (name,phone,footer_note,paper,auto_print,plan_id,expires_at,is_active,created_at) VALUES ($1,$2,$3,$4,1,$5,$6,1,$7) RETURNING *',
        [o.store_name, o.phone, 'Terima kasih atas kunjungan Anda', '80', plan.id, exp, now()]);
      password = U.randomPassword(10);
      [user] = await t.q('INSERT INTO users (store_id,name,email,phone,password,role,is_active,created_at) VALUES ($1,$2,$3,$4,$5,$6,1,$7) RETURNING *',
        [store.id, o.customer_name, o.email.toLowerCase(), o.phone, hashPassword(password), 'owner', now()]);
      await t.q('UPDATE orders SET store_id=$1 WHERE id=$2', [store.id, o.id]);
    }
    await t.q("UPDATE orders SET status='paid', paid_at=$1 WHERE id=$2", [now(), o.id]);
    return { order: o, store, user, plan };
  });

  let message, subject;
  if (password) {
    subject = 'Akun kasir Anda sudah aktif';
    message = credentialsMessage({ name: result.order.customer_name, storeName: result.store.name, email: result.user.email, password, expiresAt: result.store.expires_at, base, free: result.plan.price === 0 || result.order.price === 0 });
  } else {
    subject = 'Langganan diperpanjang';
    message = `Halo ${result.order.customer_name},\n\nPembayaran perpanjangan untuk toko "${result.store.name}" sudah dikonfirmasi. Langganan aktif sampai ${expText(result.store.expires_at)}.\n\nTerima kasih.`;
  }
  const sent = await notify({ email: result.order.email, phone: result.order.phone, subject, message });
  return { store: result.store, user: result.user, password, message, subject, sent, expiresAt: result.store.expires_at };
}

// ---------- Laporan ----------
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function periodRange(type, period) {
  const today = U.ymd(now());
  if (type === 'monthly') {
    const m = /^(\d{4})-(\d{2})$/.exec(period || '') ? period : today.slice(0, 7);
    const y = +m.slice(0, 4), mo = +m.slice(5, 7);
    const ok = mo >= 1 && mo <= 12 ? [y, mo] : [+today.slice(0, 4), +today.slice(5, 7)];
    return { type, period: `${ok[0]}-${U.pad(ok[1])}`, start: U.startOfDay(ok[0], ok[1], 1), end: U.startOfDay(ok[1] === 12 ? ok[0] + 1 : ok[0], ok[1] === 12 ? 1 : ok[1] + 1, 1), label: `Bulan ${MONTHS[ok[1] - 1]} ${ok[0]}` };
  }
  if (type === 'yearly') {
    const y = /^\d{4}$/.test(period || '') ? +period : +today.slice(0, 4);
    return { type, period: String(y), start: U.startOfDay(y, 1, 1), end: U.startOfDay(y + 1, 1, 1), label: `Tahun ${y}` };
  }
  const d = /^\d{4}-\d{2}-\d{2}$/.test(period || '') ? period : today;
  const [y, m, dd] = d.split('-').map(Number);
  return { type: 'daily', period: d, start: U.startOfDay(y, m, dd), end: U.startOfDay(y, m, dd) + 86400000, label: `Tanggal ${U.fmtDate(U.startOfDay(y, m, dd) + 3600000)}` };
}

async function buildReport(storeId, type, period) {
  const r = periodRange(type, period);
  const sales = await db.q(
    `SELECT s.*, u.name AS cashier FROM sales s LEFT JOIN users u ON u.id=s.user_id
     WHERE s.store_id=$1 AND s.created_at>=$2 AND s.created_at<$3 ORDER BY s.created_at`, [storeId, r.start, r.end]);
  const items = await db.q(
    `SELECT i.*, s.invoice_no, s.created_at AS sold_at FROM sale_items i JOIN sales s ON s.id=i.sale_id
     WHERE s.store_id=$1 AND s.created_at>=$2 AND s.created_at<$3 ORDER BY s.created_at, i.id`, [storeId, r.start, r.end]);
  const sum = { count: sales.length, subtotal: 0, discount: 0, total: 0, cost: 0, profit: 0 };
  for (const s of sales) { sum.subtotal += s.subtotal; sum.discount += s.discount_amount; sum.total += s.total; sum.cost += s.total_cost; sum.profit += s.profit; }
  sum.margin = sum.total ? sum.profit / sum.total : 0;
  const groups = new Map();
  if (r.type !== 'daily') {
    for (const s of sales) {
      const k = r.type === 'monthly' ? U.ymd(s.created_at) : U.ymd(s.created_at).slice(0, 7);
      const label = r.type === 'monthly' ? U.fmtDate(s.created_at) : MONTHS[+k.slice(5, 7) - 1] + ' ' + k.slice(0, 4);
      const g = groups.get(k) || { key: k, label, count: 0, total: 0, cost: 0, profit: 0, discount: 0 };
      g.count++; g.total += s.total; g.cost += s.total_cost; g.profit += s.profit; g.discount += s.discount_amount;
      groups.set(k, g);
    }
  }
  const top = new Map();
  for (const i of items) {
    const t = top.get(i.name) || { name: i.name, qty: 0, revenue: 0, profit: 0 };
    t.qty += i.qty; t.revenue += i.subtotal; t.profit += i.subtotal - i.cost * i.qty;
    top.set(i.name, t);
  }
  return { ...r, sales, items, sum, groups: [...groups.values()], top: [...top.values()].sort((a, b) => b.qty - a.qty).slice(0, 10) };
}


// ---------- Pembayaran developer (QRIS / transfer bank) ----------
async function paymentConfig() {
  const qrisOn = (await getSetting('pay_qris', '1')) === '1', trfOn = (await getSetting('pay_transfer', '1')) === '1';
  const hasQris = !!(await getSetting('qris_data'));
  const banks = trfOn ? await db.q('SELECT id,bank,account_no,account_name FROM bank_accounts WHERE is_active=1 ORDER BY id') : [];
  return { qris: qrisOn && hasQris, qrisOn, hasQris, transferOn: trfOn, transfer: trfOn && banks.length > 0, banks };
}

// ---------- Keuntungan developer ----------
// Pendapatan = harga paket pesanan lunas (kode unik tidak dihitung); keuntungan = pendapatan - biaya operasional.
async function profitReport(year) {
  const start = U.startOfDay(year, 1, 1), end = U.startOfDay(year + 1, 1, 1);
  const orders = await db.q("SELECT o.price,o.paid_at,o.type,o.pay_method,p.name AS plan_name FROM orders o LEFT JOIN plans p ON p.id=o.plan_id WHERE o.status='paid' AND o.price>0 AND o.paid_at>=$1 AND o.paid_at<$2", [start, end]);
  const exps = await db.q('SELECT * FROM dev_expenses WHERE spent_at>=$1 AND spent_at<$2 ORDER BY spent_at DESC, id DESC', [start, end]);
  const months = MONTHS.map((label, i) => ({ label, orders: 0, income: 0, expense: 0, net: 0, cum: 0 }));
  const byPlan = new Map(), byMethod = new Map();
  let renew = 0, fresh = 0;
  for (const o of orders) {
    const m = +U.ymd(o.paid_at).slice(5, 7) - 1;
    months[m].orders++; months[m].income += o.price;
    byPlan.set(o.plan_name || '-', (byPlan.get(o.plan_name || '-') || 0) + o.price);
    const k = o.pay_method === 'transfer' ? 'Transfer bank' : o.pay_method === 'qris' ? 'QRIS' : 'Manual / lainnya';
    byMethod.set(k, (byMethod.get(k) || 0) + o.price);
    if (o.type === 'renew') renew++; else fresh++;
  }
  for (const e of exps) months[+U.ymd(e.spent_at).slice(5, 7) - 1].expense += e.amount;
  let cum = 0;
  for (const m of months) { m.net = m.income - m.expense; cum += m.net; m.cum = cum; }
  const income = months.reduce((a, m) => a + m.income, 0), expense = months.reduce((a, m) => a + m.expense, 0);
  const n = async (sql, pr) => (await db.one(sql, pr)).n;
  const allIncome = await n("SELECT COALESCE(SUM(price),0) AS n FROM orders WHERE status='paid' AND price>0");
  const allExpense = await n('SELECT COALESCE(SUM(amount),0) AS n FROM dev_expenses');
  const today = S_range('daily'), mon = S_range('monthly');
  const inc = (r) => n("SELECT COALESCE(SUM(price),0) AS n FROM orders WHERE status='paid' AND price>0 AND paid_at>=$1 AND paid_at<$2", [r.start, r.end]);
  return {
    year, months, expenses: exps, income, expense, net: income - expense, orders: orders.length, renew, fresh,
    byPlan: [...byPlan].sort((a, b) => b[1] - a[1]), byMethod: [...byMethod].sort((a, b) => b[1] - a[1]),
    all: { income: allIncome, expense: allExpense, net: allIncome - allExpense },
    today: await inc(today), month: await inc(mon),
    freeAccounts: await n("SELECT COUNT(*) AS n FROM orders WHERE status='paid' AND price=0 AND type='new'"),
  };
}
const S_range = (t) => periodRange(t);

module.exports = { paymentConfig, profitReport, expText, getSetting, setSetting, seed, createOrder, activateOrder, credentialsMessage, buildReport, periodRange, MONTHS, now };
