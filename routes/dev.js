const db = require('../lib/db');
const S = require('../lib/services');
const V = require('../lib/validate');
const U = require('../lib/util');
const { role } = require('../lib/guards');
const { hashPassword, verifyPassword } = require('../lib/security');
const { notify } = require('../lib/notify');
const D = require('../views/dev');
const ST = require('../lib/storage');
const BK = require('../lib/banks');

const dev = role('developer');
const baseUrl = (c) => (process.env.APP_URL || `${c.https ? 'https' : 'http'}://${c.req.headers['x-forwarded-host'] || c.req.headers.host}`).replace(/\/+$/, '');
const takeResult = (c) => { const r = c.session.result; delete c.session.result; return r; };

function putResult(c, title, r, order) {
  c.session.result = {
    title, message: r.message, subject: r.subject, sent: { email: r.sent.email, whatsapp: r.sent.whatsapp, errors: (r.sent.errors || []).map((e) => e.slice(0, 140)) },
    email: order.email, phone: order.phone,
  };
}

module.exports = (app) => {
  app.get('/dev', dev, async (c) => {
    const first = S.periodRange('monthly');
    const n = async (sql, p) => (await db.one(sql, p)).n;
    const [active, expired, review, pw, month, all, orders] = await Promise.all([
      n('SELECT COUNT(*) AS n FROM stores WHERE is_active=1 AND (expires_at IS NULL OR expires_at>=$1)', [Date.now()]),
      n('SELECT COUNT(*) AS n FROM stores WHERE is_active=0 OR expires_at<$1', [Date.now()]),
      n("SELECT COUNT(*) AS n FROM orders WHERE status='review'"), n("SELECT COUNT(*) AS n FROM password_requests WHERE status='pending'"),
      n("SELECT COALESCE(SUM(price),0) AS n FROM orders WHERE status='paid' AND paid_at>=$1 AND paid_at<$2", [first.start, first.end]),
      n("SELECT COALESCE(SUM(price),0) AS n FROM orders WHERE status='paid'"),
      db.q('SELECT id,code,store_name,total,status,created_at FROM orders ORDER BY created_at DESC LIMIT 8'),
    ]);
    c.html(D.dashboard(c, { active, expired, review, pw, month, all, orders }));
  });

  // ---------- Paket ----------
  app.get('/dev/paket', dev, async (c) => c.html(D.plans(c, await db.q("SELECT * FROM plans ORDER BY CASE kind WHEN 'demo' THEN 0 WHEN 'free' THEN 1 ELSE 2 END, price, duration_days"), (await S.getSetting('free_auto', '1')) === '1')));
  app.get('/dev/paket/baru', dev, (c) => c.html(D.planForm(c, null, V.takeOld(c))));
  const getPlan = async (c) => { const p = await db.one('SELECT * FROM plans WHERE id=$1', [U.toInt(c.params.id, 0)]); if (!p) throw new U.HttpError(404, 'Paket tidak ditemukan.'); return p; };
  app.get('/dev/paket/:id/edit', dev, async (c) => c.html(D.planForm(c, await getPlan(c), V.takeOld(c))));
  function readPlan(c) {
    const b = c.body, kind = ['paid', 'free', 'demo'].includes(b.kind) ? b.kind : 'paid';
    const d = { kind, name: V.str(b.name, 80), description: V.str(b.description, 200), max: U.toInt(b.max_cashiers, 0), maxAdmins: U.toInt(b.max_admins, 0), maxProducts: U.toInt(b.max_products, 0), lifetime: 0, days: U.toInt(b.duration_days, NaN), price: U.toInt(b.price, NaN) };
    V.need(d.name, 'Nama paket wajib diisi.');
    V.need(d.max >= 0 && d.maxAdmins >= 0 && d.maxProducts >= 0, 'Batas akun/produk tidak valid.');
    if (kind === 'demo') {   // demo: pilih 3 atau 7 hari, selalu gratis
      d.days = U.toInt(b.demo_days, NaN);
      V.need([3, 7].includes(d.days), 'Durasi demo harus 3 atau 7 hari.');
      d.price = 0;
    } else if (kind === 'free') {   // gratis: bisa seumur hidup atau durasi tertentu
      d.price = 0;
      if (b.duration_mode === 'lifetime') { d.lifetime = 1; d.days = 0; }
      else V.need(Number.isFinite(d.days) && d.days >= 1 && d.days <= 3650, 'Durasi harus 1–3650 hari, atau pilih seumur hidup.');
    } else {
      V.need(Number.isFinite(d.days) && d.days >= 1 && d.days <= 3650, 'Durasi harus 1–3650 hari.');
      V.need(Number.isFinite(d.price) && d.price >= 1000, 'Harga minimal Rp 1.000.');
    }
    return d;
  }
  const PLAN_COLS = 'name,description,duration_days,price,max_cashiers,max_admins,max_products,is_active,kind,lifetime';
  app.post('/dev/paket/pengaturan', dev, async (c) => {   // pendaftaran gratis: otomatis / perlu persetujuan
    await S.setSetting('free_auto', c.body.free_auto === '0' ? '0' : '1');
    c.flash('success', 'Pengaturan pendaftaran gratis disimpan.'); c.redirect('/dev/paket');
  });
  app.post('/dev/paket', dev, V.safe(async (c) => {
    const d = readPlan(c);
    await db.q(`INSERT INTO plans (${PLAN_COLS},created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [d.name, d.description, d.days, d.price, d.max, d.maxAdmins, d.maxProducts, c.body.is_active ? 1 : 0, d.kind, d.lifetime, Date.now()]);
    c.flash('success', 'Paket ditambahkan.'); c.redirect('/dev/paket');
  }, '/dev/paket/baru'));
  app.post('/dev/paket/:id', dev, V.safe(async (c) => {
    const p = await getPlan(c), d = readPlan(c);
    await db.q('UPDATE plans SET name=$1,description=$2,duration_days=$3,price=$4,max_cashiers=$5,max_admins=$6,max_products=$7,is_active=$8,kind=$9,lifetime=$10 WHERE id=$11', [d.name, d.description, d.days, d.price, d.max, d.maxAdmins, d.maxProducts, c.body.is_active ? 1 : 0, d.kind, d.lifetime, p.id]);
    c.flash('success', 'Paket diperbarui.'); c.redirect('/dev/paket');
  }, (c) => `/dev/paket/${c.params.id}/edit`));
  app.post('/dev/paket/:id/hapus', dev, async (c) => {
    const p = await getPlan(c);
    if ((await db.one('SELECT id FROM orders WHERE plan_id=$1 LIMIT 1', [p.id])) || (await db.one('SELECT id FROM stores WHERE plan_id=$1 LIMIT 1', [p.id]))) {
      await db.q('UPDATE plans SET is_active=0 WHERE id=$1', [p.id]); c.flash('info', 'Paket sudah dipakai, jadi hanya dinonaktifkan.');
    } else { await db.q('DELETE FROM plans WHERE id=$1', [p.id]); c.flash('success', 'Paket dihapus.'); }
    c.redirect('/dev/paket');
  });

  // ---------- Pesanan ----------
  const ORDER_SQL = 'SELECT o.id,o.code,o.type,o.store_id,o.store_name,o.customer_name,o.email,o.phone,o.price,o.unique_code,o.total,o.status,o.note,o.paid_at,o.created_at,o.proof_mime,o.pay_method,o.pay_detail,p.name AS plan_name,p.duration_days,p.lifetime,p.kind AS plan_kind FROM orders o LEFT JOIN plans p ON p.id=o.plan_id';
  app.get('/dev/pesanan', dev, async (c) => {
    const status = ['review', 'pending', 'paid', 'rejected'].includes(c.query.status) ? c.query.status : '';
    const per = 20, pg = Math.max(1, U.toInt(c.query.page, 1)), where = status ? 'WHERE o.status=$1' : '', params = status ? [status] : [];
    const total = (await db.one(`SELECT COUNT(*) AS n FROM orders o ${where}`, params)).n;
    const rows = await db.q(`${ORDER_SQL} ${where} ORDER BY CASE o.status WHEN 'review' THEN 0 ELSE 1 END, o.created_at DESC LIMIT ${per} OFFSET ${(pg - 1) * per}`, params);
    c.html(D.orders(c, rows, total, pg, per, status));
  });
  const getOrder = async (c) => { const o = await db.one(`${ORDER_SQL} WHERE o.id=$1`, [U.toInt(c.params.id, 0)]); if (!o) throw new U.HttpError(404, 'Pesanan tidak ditemukan.'); return o; };
  app.get('/dev/pesanan/:id', dev, async (c) => c.html(D.orderShow(c, await getOrder(c), takeResult(c))));
  app.get('/dev/pesanan/:id/bukti', dev, async (c) => {
    const r = await db.one('SELECT proof_data AS d, proof_mime AS m FROM orders WHERE id=$1', [U.toInt(c.params.id, 0)]);
    if (!r || !r.d) throw new U.HttpError(404, 'Belum ada bukti.');
    const buf = await ST.unpack(r.d);
    if (!buf) throw new U.HttpError(404, 'Bukti tidak dapat dibaca.');
    c.file(buf, r.m, { 'Cache-Control': 'private, max-age=300' });
  });
  app.post('/dev/pesanan/:id/setujui', dev, async (c) => {
    const o = await getOrder(c);
    try {
      const r = await S.activateOrder(o.id, baseUrl(c));
      putResult(c, o.type === 'renew' ? 'Perpanjangan disetujui' : 'Pembayaran disetujui, akun dibuat', r, o);
      c.flash('success', 'Pesanan disetujui.');
    } catch (e) { if (e.status) { c.flash('error', e.message); } else throw e; }
    c.redirect('/dev/pesanan/' + o.id);
  });
  app.post('/dev/pesanan/:id/tolak', dev, async (c) => {
    const o = await getOrder(c);
    if (o.status === 'paid') { c.flash('error', 'Pesanan sudah lunas, tidak bisa ditolak.'); return c.redirect('/dev/pesanan/' + o.id); }
    await db.q("UPDATE orders SET status='rejected', note=$1 WHERE id=$2", [V.str(c.body.note, 150) || null, o.id]);
    c.flash('info', 'Pesanan ditolak. Pelanggan dapat mengunggah ulang bukti dari halaman pembayaran.'); c.redirect('/dev/pesanan/' + o.id);
  });
  app.post('/dev/pesanan/:id/kirim-ulang', dev, async (c) => {
    const o = await getOrder(c);
    const owner = o.store_id && (await db.one("SELECT id,name,email,phone FROM users WHERE store_id=$1 AND role='owner' ORDER BY id LIMIT 1", [o.store_id]));
    if (!owner) throw new U.HttpError(404, 'Akun pemilik tidak ditemukan.');
    const store = await db.one('SELECT name,expires_at FROM stores WHERE id=$1', [o.store_id]);
    const pw = U.randomPassword(10);
    await db.q('UPDATE users SET password=$1 WHERE id=$2', [hashPassword(pw), owner.id]);
    const message = S.credentialsMessage({ name: owner.name, storeName: store.name, email: owner.email, password: pw, expiresAt: store.expires_at, base: baseUrl(c) });
    const sent = await notify({ email: owner.email, phone: owner.phone, subject: 'Akun kasir Anda', message });
    putResult(c, 'Akun dikirim ulang dengan password baru', { message, subject: 'Akun kasir Anda', sent }, { email: owner.email, phone: owner.phone });
    c.redirect('/dev/pesanan/' + o.id);
  });

  // ---------- Pelanggan ----------
  const STORE_SQL = `SELECT s.id,s.name,s.expires_at,s.is_active,s.created_at,s.plan_id,p.name AS plan_name,p.kind AS plan_kind,
    (SELECT name FROM users WHERE store_id=s.id AND role='owner' ORDER BY id LIMIT 1) AS owner_name,
    (SELECT email FROM users WHERE store_id=s.id AND role='owner' ORDER BY id LIMIT 1) AS owner_email,
    (SELECT COUNT(*) FROM users WHERE store_id=s.id AND role='cashier') AS cashiers,
    (SELECT COUNT(*) FROM users WHERE store_id=s.id AND role='admin') AS admins
    FROM stores s LEFT JOIN plans p ON p.id=s.plan_id`;
  app.get('/dev/pelanggan', dev, async (c) => c.html(D.customers(c, await db.q(`${STORE_SQL} ORDER BY s.created_at DESC`))));
  app.get('/dev/pelanggan/baru', dev, async (c) => c.html(D.customerForm(c, await db.q('SELECT * FROM plans WHERE is_active=1 ORDER BY price'), V.takeOld(c))));
  app.post('/dev/pelanggan', dev, V.safe(async (c) => {
    const b = c.body, plan = await db.one('SELECT * FROM plans WHERE id=$1', [U.toInt(b.plan_id, 0)]);
    V.need(plan, 'Pilih paket.');
    const d = { store_name: V.str(b.store_name, 100), customer_name: V.str(b.customer_name, 100), email: V.str(b.email, 150).toLowerCase(), phone: V.str(b.phone, 20) };
    V.need(d.store_name && d.customer_name, 'Nama toko dan pemilik wajib diisi.');
    V.need(U.validEmail(d.email), 'Format email tidak valid.'); V.need(U.validPhone(d.phone), 'Nomor HP tidak valid.');
    V.need(!(await db.one('SELECT id FROM users WHERE email=$1', [d.email])), 'Email sudah terdaftar.');
    const paid = String(b.paid || '').trim() === '' ? plan.price : U.toInt(b.paid, NaN);
    V.need(Number.isFinite(paid) && paid >= 0, 'Nominal dibayar tidak valid.');
    const o = await S.createOrder({ type: 'new', plan_id: plan.id, ...d, phone: U.normalizePhone(d.phone), price: paid, unique_code: 0 });
    const r = await S.activateOrder(o.id, baseUrl(c));
    putResult(c, 'Akun pelanggan dibuat', r, { email: d.email, phone: U.normalizePhone(d.phone) });
    c.redirect('/dev/pelanggan/' + r.store.id);
  }, '/dev/pelanggan/baru'));
  const getStore = async (c) => { const s = await db.one(`${STORE_SQL} WHERE s.id=$1`, [U.toInt(c.params.id, 0)]); if (!s) throw new U.HttpError(404, 'Toko tidak ditemukan.'); return s; };
  app.get('/dev/pelanggan/:id', dev, async (c) => {
    const s = await getStore(c);
    const [users, orders, plans] = await Promise.all([
      db.q('SELECT id,name,email,role,is_active FROM users WHERE store_id=$1 ORDER BY role DESC, name', [s.id]),
      db.q('SELECT id,code,total,status,created_at FROM orders WHERE store_id=$1 ORDER BY created_at DESC LIMIT 30', [s.id]),
      db.q('SELECT * FROM plans WHERE is_active=1 ORDER BY price')]);
    c.html(D.customerShow(c, s, users, orders, plans, takeResult(c)));
  });
  app.post('/dev/pelanggan/:id/perpanjang', dev, async (c) => {
    const s = await getStore(c), plan = await db.one('SELECT * FROM plans WHERE id=$1', [U.toInt(c.body.plan_id, 0)]);
    if (!plan) throw new U.HttpError(400, 'Pilih paket.');
    const owner = await db.one("SELECT name,email,phone FROM users WHERE store_id=$1 AND role='owner' ORDER BY id LIMIT 1", [s.id]) || { name: s.name, email: 'tidak-ada@example.com', phone: '0000000000' };
    const o = await S.createOrder({ type: 'renew', plan_id: plan.id, store_id: s.id, customer_name: owner.name, store_name: s.name, email: owner.email, phone: U.normalizePhone(owner.phone || '0000000000'), price: plan.price, unique_code: 0 });
    const r = await S.activateOrder(o.id, baseUrl(c));
    putResult(c, 'Langganan diperpanjang', r, owner);
    c.redirect('/dev/pelanggan/' + s.id);
  });
  app.post('/dev/pelanggan/:id/status', dev, async (c) => {
    const s = await getStore(c);
    await db.q('UPDATE stores SET is_active=$1 WHERE id=$2', [s.is_active ? 0 : 1, s.id]);
    c.flash('success', s.is_active ? 'Toko dinonaktifkan.' : 'Toko diaktifkan.'); c.redirect('/dev/pelanggan/' + s.id);
  });

  // ---------- Persetujuan password ----------
  app.get('/dev/password', dev, async (c) => c.html(D.passwords(c, await db.q(`SELECT r.id,r.status,r.created_at,u.name,u.email,u.role,s.name AS store_name FROM password_requests r JOIN users u ON u.id=r.user_id LEFT JOIN stores s ON s.id=u.store_id ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 100`))));
  const getReq = async (c) => {
    const r = await db.one('SELECT r.*, u.name, u.email, u.phone FROM password_requests r JOIN users u ON u.id=r.user_id WHERE r.id=$1', [U.toInt(c.params.id, 0)]);
    if (!r) throw new U.HttpError(404, 'Pengajuan tidak ditemukan.');
    return r;
  };
  app.post('/dev/password/:id/setujui', dev, async (c) => {
    const r = await getReq(c);
    if (r.status !== 'pending') { c.flash('error', 'Pengajuan sudah diproses.'); return c.redirect('/dev/password'); }
    await db.tx(async (t) => {
      await t.q('UPDATE users SET password=$1 WHERE id=$2', [r.new_password, r.user_id]);
      await t.q("UPDATE password_requests SET status='approved', handled_at=$1 WHERE id=$2", [Date.now(), r.id]);
    });
    const sent = await notify({ email: r.email, phone: r.phone, subject: 'Pergantian password disetujui', message: `Halo ${r.name}, pengajuan ganti password Anda telah disetujui developer. Silakan login dengan password baru yang Anda tentukan.` });
    c.flash('success', `Password ${r.name} diganti.${sent.errors.length ? ' (Notifikasi otomatis belum terkirim.)' : ''}`); c.redirect('/dev/password');
  });
  app.post('/dev/password/:id/tolak', dev, async (c) => {
    const r = await getReq(c);
    if (r.status === 'pending') await db.q("UPDATE password_requests SET status='rejected', handled_at=$1 WHERE id=$2", [Date.now(), r.id]);
    c.flash('info', 'Pengajuan ditolak.'); c.redirect('/dev/password');
  });

  // ---------- Pengaturan developer ----------
  app.get('/dev/pengaturan', dev, async (c) => {
    const me = await db.one('SELECT name,email FROM users WHERE id=$1', [c.user.id]);
    c.html(D.devSettings(c, await S.getSetting('support_phone', ''), me, V.takeOld(c)));
  });
  app.post('/dev/pengaturan', dev, V.safe(async (c) => {
    await S.setSetting('support_phone', V.str(c.body.support_phone, 20));
    c.flash('success', 'Pengaturan disimpan.'); c.redirect('/dev/pengaturan');
  }, '/dev/pengaturan'));
  app.post('/dev/pengaturan/profil', dev, V.safe(async (c) => {
    const name = V.str(c.body.name, 100), email = V.str(c.body.email, 150).toLowerCase();
    V.need(name, 'Nama wajib diisi.'); V.need(U.validEmail(email), 'Format email tidak valid.');
    V.need(!(await db.one('SELECT id FROM users WHERE email=$1 AND id<>$2', [email, c.user.id])), 'Email sudah dipakai akun lain.');
    await db.q('UPDATE users SET name=$1, email=$2 WHERE id=$3', [name, email, c.user.id]);
    c.flash('success', 'Profil disimpan.'); c.redirect('/dev/pengaturan');
  }, '/dev/pengaturan'));
  app.post('/dev/pengaturan/password', dev, V.safe(async (c) => {
    const u = await db.one('SELECT password FROM users WHERE id=$1', [c.user.id]);
    V.need(verifyPassword(String(c.body.current_password || ''), u.password), 'Password saat ini salah.');
    V.need(String(c.body.password || '').length >= 8, 'Password baru minimal 8 karakter.');
    V.need(c.body.password === c.body.password2, 'Konfirmasi password tidak sama.');
    await db.q('UPDATE users SET password=$1 WHERE id=$2', [hashPassword(c.body.password), c.user.id]);
    c.flash('success', 'Password developer diganti.'); c.redirect('/dev/pengaturan');
  }, '/dev/pengaturan'));

  // ---------- Pembayaran: QRIS & transfer bank ----------
  app.get('/dev/pembayaran', dev, async (c) => {
    const [cfg, banks, note] = await Promise.all([S.paymentConfig(), db.q('SELECT * FROM bank_accounts ORDER BY id'), S.getSetting('payment_note', '')]);
    c.html(D.payments(c, cfg, banks, note, BK, V.takeOld(c)));
  });
  app.post('/dev/pembayaran/metode', dev, async (c) => {
    await S.setSetting('pay_qris', c.body.pay_qris ? '1' : '0'); await S.setSetting('pay_transfer', c.body.pay_transfer ? '1' : '0');
    c.flash('success', 'Metode pembayaran disimpan.'); c.redirect('/dev/pembayaran');
  });
  app.post('/dev/pembayaran/qris', dev, V.safe(async (c) => {
    const img = V.parseImage(c.body.qris, 700 * 1024, 'Gambar QRIS');
    if (img) {
      const old = await S.getSetting('qris_data');
      await S.setSetting('qris_data', await ST.pack('qris', null, img)); await S.setSetting('qris_mime', img.mime);
      await ST.remove(old);
    }
    await S.setSetting('payment_note', V.str(c.body.payment_note, 400));
    c.flash('success', 'QRIS & catatan pembayaran disimpan.'); c.redirect('/dev/pembayaran');
  }, '/dev/pembayaran'));
  app.post('/dev/pembayaran/bank', dev, V.safe(async (c) => {
    const b = c.body, bank = b.bank === '_lain' ? V.str(b.bank_other, 60) : V.str(b.bank, 60);
    const no = String(b.account_no || '').replace(/[\s.-]/g, ''), name = V.str(b.account_name, 100);
    V.need(bank, 'Pilih bank atau isi nama bank.');
    V.need(/^\d{5,25}$/.test(no), 'Nomor rekening harus berupa angka 5–25 digit.');
    V.need(name, 'Nama pemilik rekening wajib diisi.');
    await db.q('INSERT INTO bank_accounts (bank,account_no,account_name,is_active,created_at) VALUES ($1,$2,$3,1,$4)', [bank, no, name, Date.now()]);
    c.flash('success', 'Rekening ditambahkan.'); c.redirect('/dev/pembayaran');
  }, '/dev/pembayaran'));
  app.post('/dev/pembayaran/bank/:id/status', dev, async (c) => {
    await db.q('UPDATE bank_accounts SET is_active=1-is_active WHERE id=$1', [U.toInt(c.params.id, 0)]); c.redirect('/dev/pembayaran');
  });
  app.post('/dev/pembayaran/bank/:id/hapus', dev, async (c) => {
    await db.q('DELETE FROM bank_accounts WHERE id=$1', [U.toInt(c.params.id, 0)]);
    c.flash('success', 'Rekening dihapus.'); c.redirect('/dev/pembayaran');
  });

  // ---------- Monitoring pelanggan aktif ----------
  app.get('/dev/monitoring', dev, async (c) => {
    const now = Date.now(), day = S.periodRange('daily'), mon = S.periodRange('monthly');
    const rows = await db.q(`SELECT s.id,s.name,s.expires_at,s.is_active,s.created_at,p.name AS plan_name,p.kind AS plan_kind,
      (SELECT name FROM users WHERE store_id=s.id AND role='owner' ORDER BY id LIMIT 1) AS owner_name,
      (SELECT phone FROM users WHERE store_id=s.id AND role='owner' ORDER BY id LIMIT 1) AS owner_phone,
      (SELECT COUNT(*) FROM users WHERE store_id=s.id AND is_active=1) AS users_n,
      (SELECT COUNT(*) FROM users WHERE store_id=s.id AND last_seen_at>$1) AS online_n,
      (SELECT MAX(last_seen_at) FROM users WHERE store_id=s.id) AS last_seen,
      (SELECT COUNT(*) FROM products WHERE store_id=s.id AND is_active=1) AS products_n,
      (SELECT COUNT(*) FROM sales WHERE store_id=s.id AND created_at>=$2 AND created_at<$3) AS sales_today,
      (SELECT COALESCE(SUM(total),0) FROM sales WHERE store_id=s.id AND created_at>=$4 AND created_at<$5) AS rev_month
      FROM stores s LEFT JOIN plans p ON p.id=s.plan_id ORDER BY s.name`, [now - 5 * 60000, day.start, day.end, mon.start, mon.end]);
    const live = (r) => r.is_active && (!r.expires_at || r.expires_at >= now);
    const f = ['active', 'online', 'expiring', 'expired', 'all'].includes(c.query.f) ? c.query.f : 'active', q = V.str(c.query.q, 60).toLowerCase();
    const stat = { active: rows.filter(live).length, online: rows.filter((r) => live(r) && r.online_n > 0).length, today: rows.filter((r) => live(r) && r.sales_today > 0).length,
      expiring: rows.filter((r) => live(r) && r.expires_at && r.expires_at - now <= 7 * 86400000).length, trial: rows.filter((r) => live(r) && r.plan_kind !== 'paid').length, expired: rows.filter((r) => !live(r)).length };
    let list = rows.filter((r) => f === 'all' || (f === 'active' && live(r)) || (f === 'online' && live(r) && r.online_n > 0) || (f === 'expiring' && live(r) && r.expires_at && r.expires_at - now <= 7 * 86400000) || (f === 'expired' && !live(r)));
    if (q) list = list.filter((r) => (r.name + ' ' + (r.owner_name || '')).toLowerCase().includes(q));
    list.sort((a, b) => (b.online_n - a.online_n) || ((b.last_seen || 0) - (a.last_seen || 0)));
    c.html(D.monitoring(c, list, stat, f, q, now));
  });

  // ---------- Keuntungan developer ----------
  app.get('/dev/keuntungan', dev, async (c) => {
    const y = U.toInt(c.query.year, +U.ymd(Date.now()).slice(0, 4));
    c.html(D.profit(c, await S.profitReport(y >= 2000 && y <= 2100 ? y : +U.ymd(Date.now()).slice(0, 4)), V.takeOld(c)));
  });
  app.post('/dev/keuntungan/biaya', dev, V.safe(async (c) => {
    const b = c.body, name = V.str(b.name, 100), amount = U.toInt(b.amount, NaN), date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : U.ymd(Date.now());
    V.need(name, 'Nama biaya wajib diisi.'); V.need(Number.isFinite(amount) && amount > 0, 'Nominal biaya tidak valid.');
    const [yy, mm, dd] = date.split('-').map(Number);
    await db.q('INSERT INTO dev_expenses (name,amount,spent_at,note,created_at) VALUES ($1,$2,$3,$4,$5)', [name, amount, U.startOfDay(yy, mm, dd) + 43200000, V.str(b.note, 150) || null, Date.now()]);
    c.flash('success', 'Biaya operasional dicatat.'); c.redirect('/dev/keuntungan?year=' + yy);
  }, '/dev/keuntungan'));
  app.post('/dev/keuntungan/biaya/:id/hapus', dev, async (c) => {
    await db.q('DELETE FROM dev_expenses WHERE id=$1', [U.toInt(c.params.id, 0)]);
    c.flash('success', 'Biaya dihapus.'); c.redirect('/dev/keuntungan');
  });
};
