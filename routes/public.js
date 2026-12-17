const fs = require('fs');
const path = require('path');
const db = require('../lib/db');
const S = require('../lib/services');
const V = require('../lib/validate');
const U = require('../lib/util');
const ST = require('../lib/storage');
const RL = require('../lib/redis');
const { verifyPassword, safeEqual } = require('../lib/security');
const { loadUser, homeFor } = require('../lib/guards');
const view = require('../views/public');
const { html } = require('../lib/html');
const { page } = require('../views/layout');

const PUB = path.join(__dirname, '..', 'public');
const STATIC = { 'app.css': 'text/css; charset=utf-8', 'app.js': 'application/javascript; charset=utf-8', 'pos.js': 'application/javascript; charset=utf-8', 'product.js': 'application/javascript; charset=utf-8', 'stok.js': 'application/javascript; charset=utf-8',
  'scan.js': 'application/javascript; charset=utf-8', 'opname.js': 'application/javascript; charset=utf-8', 'plan.js': 'application/javascript; charset=utf-8', 'pay.js': 'application/javascript; charset=utf-8', 'html5-qrcode.min.js': 'application/javascript; charset=utf-8' };
const cache = new Map();
// Pembatas percobaan memakai Upstash Redis (dibagi ke semua instance) atau memori lokal bila Redis belum diatur.
const baseUrl = (c) => (process.env.APP_URL || `${c.https ? 'https' : 'http'}://${c.req.headers['x-forwarded-host'] || c.req.headers.host}`).replace(/\/+$/, '');

module.exports = (app) => {
  app.get('/static/:file', (c) => {
    const f = c.params.file;
    if (!STATIC[f]) throw new U.HttpError(404, 'File tidak ada.');
    if (!cache.has(f)) cache.set(f, fs.readFileSync(path.join(PUB, f)));
    c.file(cache.get(f), STATIC[f], { 'Cache-Control': 'public, max-age=3600' });
  });

  // ---- Media (gambar disimpan di database) ----
  const media = async (c, sql, params) => {
    const r = await db.one(sql, params);
    if (!r || !r.d) throw new U.HttpError(404, 'Gambar tidak ada.');
    const buf = await ST.unpack(r.d);
    if (!buf) throw new U.HttpError(404, 'Gambar tidak dapat dibaca.');
    c.file(buf, r.m, { 'Cache-Control': 'public, max-age=86400' });
  };
  app.get('/media/product/:id', (c) => media(c, 'SELECT image_data AS d, image_mime AS m FROM products WHERE id=$1', [U.toInt(c.params.id, 0)]));
  app.get('/media/store/:id', (c) => media(c, 'SELECT logo_data AS d, logo_mime AS m FROM stores WHERE id=$1', [U.toInt(c.params.id, 0)]));
  app.get('/media/qris', async (c) => {
    const d = await S.getSetting('qris_data'), m = await S.getSetting('qris_mime', 'image/png');
    if (!d) throw new U.HttpError(404, 'QRIS belum diunggah.');
    const buf = await ST.unpack(d);
    if (!buf) throw new U.HttpError(404, 'QRIS tidak dapat dibaca.');
    c.file(buf, m, { 'Cache-Control': 'public, max-age=60' });
  });

  // ---- Setup (migrasi + seed lewat browser) ----
  app.get('/setup/:key', async (c) => {
    const key = process.env.SETUP_KEY || '';
    if (!key || !safeEqual(c.params.key, key)) throw new U.HttpError(404, 'Halaman tidak ditemukan.');
    await db.migrate();
    const log = await S.seed();
    c.html(page(c, 'Setup', html`<div class="card"><h1>Setup selesai ✓</h1><div class="pre">${['Tabel database siap.', ...log].join('\n')}</div>
      <div class="alert warn">Penting: hapus variabel SETUP_KEY di Vercel lalu redeploy, supaya halaman ini tidak bisa dibuka lagi.</div><a class="btn pri" href="/login">Ke halaman login</a></div>`));
  });

  // ---- Landing & pesanan ----
  app.get('/', async (c) => {
    await loadUser(c);
    const plans = await db.q("SELECT * FROM plans WHERE is_active=1 ORDER BY CASE kind WHEN 'demo' THEN 0 WHEN 'free' THEN 1 ELSE 2 END, price, duration_days");
    c.html(view.landing(c, plans, await S.getSetting('support_phone', '')));
  });

  const getPlan = async (c) => {
    const p = await db.one("SELECT * FROM plans WHERE id=$1 AND is_active=1 AND kind='paid'", [U.toInt(c.params.planId, 0)]);
    if (!p) throw new U.HttpError(404, 'Paket tidak ditemukan.');
    return p;
  };
  app.get('/pesan/:planId', async (c) => { await loadUser(c); c.html(view.orderForm(c, await getPlan(c), V.takeOld(c))); });
  app.post('/pesan/:planId', V.safe(async (c) => {
    const plan = await getPlan(c);
    const b = c.body;
    const d = { store_name: V.str(b.store_name, 100), customer_name: V.str(b.customer_name, 100), email: V.str(b.email, 150).toLowerCase(), phone: V.str(b.phone, 20) };
    V.need(d.store_name && d.customer_name, 'Nama toko dan nama pemilik wajib diisi.');
    V.need(U.validEmail(d.email), 'Format email tidak valid.');
    V.need(U.validPhone(d.phone), 'Nomor HP tidak valid (contoh: 081234567890).');
    V.need(!(await db.one('SELECT id FROM users WHERE email=$1', [d.email])), 'Email sudah terdaftar. Gunakan email lain atau login lalu perpanjang dari menu Langganan.');
    const o = await S.createOrder({ type: 'new', plan_id: plan.id, ...d, phone: U.normalizePhone(d.phone), price: plan.price, unique_code: 1 + Math.floor(Math.random() * 499) });
    c.redirect('/bayar/' + o.code);
  }, (c) => '/pesan/' + c.params.planId));

  // ---- Paket gratis / demo (tanpa pembayaran) ----
  const getFreePlan = async (c) => {
    const p = await db.one("SELECT * FROM plans WHERE id=$1 AND is_active=1 AND kind IN ('demo','free')", [U.toInt(c.params.planId, 0)]);
    if (!p) throw new U.HttpError(404, 'Paket tidak ditemukan.');
    return p;
  };
  app.get('/coba/selesai', async (c) => {
    const s = c.session.signup; delete c.session.signup;
    if (!s) return c.redirect('/');
    c.html(view.signupDone(c, s));
  });
  app.get('/coba/:planId', async (c) => { await loadUser(c); c.html(view.freeForm(c, await getFreePlan(c), V.takeOld(c))); });
  app.post('/coba/:planId', V.safe(async (c) => {
    const plan = await getFreePlan(c), b = c.body;
    const ip = String(c.req.headers['x-forwarded-for'] || c.req.socket.remoteAddress || '').split(',')[0].trim();
    const sk = 'signup:' + ip;
    V.need((await RL.count(sk)) < 5, 'Terlalu banyak pendaftaran dari jaringan ini. Coba lagi nanti.');
    const d = { store_name: V.str(b.store_name, 100), customer_name: V.str(b.customer_name, 100), email: V.str(b.email, 150).toLowerCase(), phone: V.str(b.phone, 20) };
    V.need(d.store_name && d.customer_name, 'Nama toko dan nama pemilik wajib diisi.');
    V.need(U.validEmail(d.email), 'Format email tidak valid.');
    V.need(U.validPhone(d.phone), 'Nomor HP tidak valid (contoh: 081234567890).');
    const phone = U.normalizePhone(d.phone);
    V.need(!(await db.one('SELECT id FROM users WHERE email=$1', [d.email])), 'Email sudah terdaftar. Silakan masuk.');
    if (plan.kind === 'demo') {
      V.need(!(await db.one("SELECT o.id FROM orders o JOIN plans p ON p.id=o.plan_id WHERE p.kind='demo' AND o.status IN ('paid','review','pending') AND (LOWER(o.email)=$1 OR o.phone=$2) LIMIT 1", [d.email, phone])), 'Email atau nomor HP ini sudah pernah memakai paket demo. Silakan pilih paket berlangganan.');
    }
    await RL.incr(sk, 3600);
    const auto = (await S.getSetting('free_auto', '1')) === '1';
    const o = await S.createOrder({ type: 'new', plan_id: plan.id, ...d, phone, price: 0, unique_code: 0, status: auto ? 'pending' : 'review' });
    if (!auto) { c.session.signup = { pending: true, store: d.store_name }; return c.redirect('/coba/selesai'); }
    const r = await S.activateOrder(o.id, baseUrl(c));
    c.session.signup = { store: r.store.name, plan: plan.name, expires: S.expText(r.expiresAt), base: baseUrl(c), email: r.user.email, password: r.password, sent: { email: r.sent.email, whatsapp: r.sent.whatsapp } };
    c.redirect('/coba/selesai');
  }, (c) => '/coba/' + c.params.planId));

  const getOrder = async (c) => {
    const o = await db.one('SELECT id,code,type,plan_id,store_name,customer_name,price,unique_code,total,status,note FROM orders WHERE code=$1', [c.params.code]);
    if (!o) throw new U.HttpError(404, 'Pesanan tidak ditemukan.');
    return o;
  };
  app.get('/bayar/:code', async (c) => {
    await loadUser(c);
    const o = await getOrder(c);
    const plan = await db.one('SELECT name FROM plans WHERE id=$1', [o.plan_id]);
    c.html(view.payPage(c, o, plan, await S.paymentConfig(), await S.getSetting('payment_note', '')));
  });
  app.post('/bayar/:code', V.safe(async (c) => {
    const o = await getOrder(c);
    V.need(o.status !== 'paid', 'Pesanan ini sudah lunas.');
    const img = V.parseImage(c.body.proof, 900 * 1024, 'Bukti pembayaran');
    V.need(img, 'Pilih gambar bukti pembayaran terlebih dahulu.');
    const cfg = await S.paymentConfig();
    const method = c.body.method === 'transfer' ? 'transfer' : c.body.method === 'qris' ? 'qris' : (cfg.qris ? 'qris' : 'transfer');
    V.need(method === 'qris' ? cfg.qris : cfg.transfer, 'Metode pembayaran yang dipilih tidak tersedia.');
    let detail = 'QRIS';
    if (method === 'transfer') {
      const bk = cfg.banks.find((x) => String(x.id) === String(c.body.bank)) || cfg.banks[0];
      detail = `${bk.bank} ${bk.account_no} a.n. ${bk.account_name}`;
    }
    await db.q("UPDATE orders SET proof_data=$1, proof_mime=$2, status='review', pay_method=$3, pay_detail=$4 WHERE id=$5", [await ST.pack('proof', o.id, img), img.mime, method, detail, o.id]);
    c.flash('success', 'Bukti pembayaran terkirim. Mohon tunggu verifikasi developer.');
    c.redirect('/bayar/' + o.code);
  }, (c) => '/bayar/' + c.params.code));

  // ---- Login ----
  app.get('/login', async (c) => { if (await loadUser(c)) return c.redirect(homeFor(c.user)); c.html(view.loginPage(c, V.takeOld(c))); });
  app.post('/login', V.safe(async (c) => {
    const email = V.str(c.body.email, 150).toLowerCase();
    const ip = String(c.req.headers['x-forwarded-for'] || c.req.socket.remoteAddress || '').split(',')[0].trim();
    const k = 'login:' + ip + '|' + email;
    V.need((await RL.count(k)) < 8, 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.');
    const u = await db.one('SELECT * FROM users WHERE email=$1', [email]);
    if (!u || !u.is_active || !verifyPassword(String(c.body.password || ''), u.password)) {
      await RL.incr(k, 600);
      throw new V.Invalid('Email atau password salah, atau akun dinonaktifkan.');
    }
    await RL.reset(k);
    await db.q('UPDATE users SET last_login_at=$1, last_seen_at=$1 WHERE id=$2', [Date.now(), u.id]);
    c.session = { csrf: c.session.csrf, uid: u.id };
    c.redirect(homeFor(u));
  }, '/login'));
  app.post('/logout', (c) => { c.session = {}; c._force = true; c.session.csrf = require('../lib/security').token(18); c.flash('info', 'Anda sudah keluar.'); c.redirect('/login'); });
};
