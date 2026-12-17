const db = require('../lib/db');
const S = require('../lib/services');
const V = require('../lib/validate');
const BT = require('../lib/batches');
const ST = require('../lib/storage');
const U = require('../lib/util');
const { role, subscribed } = require('../lib/guards');
const { hashPassword, verifyPassword } = require('../lib/security');
const { buildXlsx } = require('../lib/xlsx');
const A = require('../views/store');
const B = require('../views/store2');

const PRODUCT_COLS = 'id,store_id,sku,name,category,unit,cost_price,margin_percent,sell_price,stock,min_stock,image_mime,is_active,created_at,updated_at,barcode,expiry_date';
const any = role('owner', 'admin', 'cashier');
const ownerOrCashier = role('owner', 'cashier');   // admin tidak boleh mengajukan ganti password sendiri
const owner = role('owner');
const manager = role('owner', 'admin');
const sid = (c) => c.user.store_id;
const pageNo = (c) => Math.max(1, U.toInt(c.query.page, 1));

module.exports = (app) => {
  // ================= Dashboard =================
  app.get('/app', any, async (c) => {
    const s = sid(c);
    const day = S.periodRange('daily'), mon = S.periodRange('monthly');
    const agg = async (r) => {
      const row = await db.one('SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS t, COALESCE(SUM(profit),0) AS p FROM sales WHERE store_id=$1 AND created_at>=$2 AND created_at<$3', [s, r.start, r.end]);
      return { count: row.n, total: row.t, profit: row.p };
    };
    const limit = U.addDaysYmd(U.ymd(Date.now()), 30);
    const [today, month, low, recent, expiring] = await Promise.all([
      agg(day), agg(mon),
      db.q('SELECT name,stock,unit FROM products WHERE store_id=$1 AND is_active=1 AND stock<=min_stock ORDER BY stock LIMIT 8', [s]),
      db.q('SELECT id,invoice_no,total,created_at FROM sales WHERE store_id=$1 ORDER BY created_at DESC LIMIT 6', [s]),
      db.q(`SELECT p.name,p.unit,b.qty AS stock,b.expiry_date FROM stock_batches b JOIN products p ON p.id=b.product_id WHERE b.store_id=$1 AND p.is_active=1 AND b.qty>0 AND b.expiry_date<>'' AND b.expiry_date<=$2 ORDER BY b.expiry_date, p.name LIMIT 8`, [s, limit]),
    ]);
    c.html(A.dashboard(c, { today, month, low, recent, expiring }));
  });

  // ================= Langganan & password (boleh saat langganan habis) =================
  app.get('/app/langganan', owner, async (c) => {
    const [plan, plans, orders] = await Promise.all([
      db.one('SELECT * FROM plans WHERE id=$1', [c.store.plan_id]),
      db.q("SELECT * FROM plans WHERE is_active=1 AND kind='paid' ORDER BY price"),
      db.q('SELECT * FROM orders WHERE store_id=$1 ORDER BY created_at DESC LIMIT 20', [sid(c)]),
    ]);
    c.html(B.subscription(c, c.store, plan, plans, orders));
  });
  app.post('/app/langganan/:planId', owner, async (c) => {
    const p = await db.one("SELECT * FROM plans WHERE id=$1 AND is_active=1 AND kind='paid'", [U.toInt(c.params.planId, 0)]);
    if (!p) throw new U.HttpError(404, 'Paket tidak ditemukan.');
    const o = await S.createOrder({ type: 'renew', plan_id: p.id, store_id: sid(c), customer_name: c.user.name, store_name: c.store.name, email: c.user.email, phone: U.normalizePhone(c.user.phone || c.store.phone || '0000000000'), price: p.price, unique_code: 1 + Math.floor(Math.random() * 499) });
    c.redirect('/bayar/' + o.code);
  });

  app.get('/app/password', ownerOrCashier, async (c) => {
    c.html(B.passwordPage(c, await db.q('SELECT * FROM password_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 10', [c.user.id])));
  });
  app.post('/app/password', ownerOrCashier, V.safe(async (c) => {
    const b = c.body;
    const u = await db.one('SELECT password FROM users WHERE id=$1', [c.user.id]);
    V.need(verifyPassword(String(b.current_password || ''), u.password), 'Password saat ini salah.');
    V.need(String(b.password || '').length >= 8, 'Password baru minimal 8 karakter.');
    V.need(b.password === b.password2, 'Konfirmasi password baru tidak sama.');
    await db.q("UPDATE password_requests SET status='rejected', handled_at=$1 WHERE user_id=$2 AND status='pending'", [Date.now(), c.user.id]);
    await db.q('INSERT INTO password_requests (user_id,new_password,status,created_at) VALUES ($1,$2,$3,$4)', [c.user.id, hashPassword(b.password), 'pending', Date.now()]);
    c.flash('success', 'Pengajuan terkirim. Password baru berlaku setelah disetujui developer.');
    c.redirect('/app/password');
  }, '/app/password'));

  const sub = [any, subscribed];
  const own = [owner, subscribed];
  const mgr = [manager, subscribed];   // pemilik + admin

  // ================= Kasir (POS) =================
  app.get('/app/kasir', ...sub, async (c) => {
    c.html(A.pos(c, await db.q(`SELECT ${PRODUCT_COLS} FROM products WHERE store_id=$1 AND is_active=1 ORDER BY name`, [sid(c)])));
  });

  app.post('/app/kasir/checkout', ...sub, async (c) => {
    const b = c.body, s = sid(c);
    const bad = (m) => { throw new U.HttpError(422, m); };
    if (!Array.isArray(b.items) || !b.items.length) bad('Keranjang kosong.');
    const qty = new Map();
    for (const it of b.items) {
      const id = U.toInt(it.id, 0), q = U.toInt(it.qty, 0);
      if (!id || q < 1 || q > 100000) bad('Data keranjang tidak valid.');
      qty.set(id, (qty.get(id) || 0) + q);
    }
    const dtype = ['none', 'percent', 'amount'].includes(b.discount_type) ? b.discount_type : 'none';
    const dval = dtype === 'none' ? 0 : Math.max(0, U.toNum(b.discount_value, 0));
    if (dtype === 'percent' && dval > 100) bad('Diskon persen maksimal 100%.');
    const method = ['tunai', 'qris', 'transfer', 'debit'].includes(b.payment_method) ? b.payment_method : 'tunai';

    let saleId = null;
    for (let attempt = 0; attempt < 4 && !saleId; attempt++) {
      try {
        saleId = await db.tx(async (t) => {
          let subtotal = 0, cost = 0; const lines = [];
          for (const [id, q] of qty) {
            const p = (await t.q('SELECT id,name,sell_price,cost_price,stock,is_active FROM products WHERE id=$1 AND store_id=$2', [id, s]))[0];
            if (!p || !p.is_active) bad('Ada produk yang tidak ditemukan / nonaktif.');
            if (p.stock < q) bad(`Stok ${p.name} tidak cukup (sisa ${p.stock}).`);
            lines.push({ p, q }); subtotal += p.sell_price * q; cost += p.cost_price * q;
          }
          const discount = dtype === 'percent' ? Math.round(subtotal * dval / 100) : dtype === 'amount' ? Math.min(Math.round(dval), subtotal) : 0;
          const total = subtotal - discount;
          let paid = method === 'tunai' ? U.toInt(b.paid, 0) : total;
          if (paid < total) bad('Uang diterima kurang dari total.');
          const day = U.ymd(Date.now()).replace(/-/g, '').slice(2);
          const cnt = (await t.q("SELECT COUNT(*) AS n FROM sales WHERE store_id=$1 AND invoice_no LIKE $2", [s, `INV${day}-%`]))[0].n;
          const inv = `INV${day}-${String(cnt + 1 + attempt).padStart(4, '0')}`;
          const [sale] = await t.q(
            `INSERT INTO sales (store_id,user_id,invoice_no,customer_name,subtotal,discount_type,discount_value,discount_amount,total,total_cost,profit,paid,change_amount,payment_method,note,created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
            [s, c.user.id, inv, V.str(b.customer_name, 100) || null, subtotal, dtype, dval, discount, total, cost, total - cost, paid, paid - total, method, null, Date.now()]);
          for (const { p, q } of lines) {
            const taken = await BT.takeFefo(t, p.id, q);   // kurangi dari batch yang paling dekat expired dulu
            if (!taken) bad(`Stok ${p.name} tidak cukup.`);
            await t.q('INSERT INTO sale_items (sale_id,product_id,name,qty,price,cost,subtotal) VALUES ($1,$2,$3,$4,$5,$6,$7)', [sale.id, p.id, p.name, q, p.sell_price, p.cost_price, p.sell_price * q]);
            let bal = p.stock;
            for (const tk of taken) {
              bal -= tk.qty;
              await t.q('INSERT INTO sale_item_batches (sale_id,product_id,expiry_date,qty) VALUES ($1,$2,$3,$4)', [sale.id, p.id, tk.expiry, tk.qty]);
              await t.q("INSERT INTO stock_movements (store_id,product_id,user_id,type,qty,balance,note,created_at,expiry_date) VALUES ($1,$2,$3,'sale',$4,$5,$6,$7,$8)", [s, p.id, c.user.id, -tk.qty, bal, inv, Date.now(), tk.expiry || null]);
            }
            await BT.sync(t, p.id);
          }
          return sale.id;
        });
      } catch (e) {
        if (/unique|duplicate/i.test(String(e.message)) && attempt < 3) continue; // nomor invoice bentrok -> coba lagi
        throw e;
      }
    }
    c.json({ ok: true, url: `/app/penjualan/${saleId}?print=1` });
  });

  // ================= Penjualan & faktur =================
  app.get('/app/penjualan', ...sub, async (c) => {
    const f = { date: /^\d{4}-\d{2}-\d{2}$/.test(c.query.date || '') ? c.query.date : '', q: V.str(c.query.q, 60) };
    const where = ['s.store_id=$1']; const params = [sid(c)];
    if (f.date) { const r = S.periodRange('daily', f.date); params.push(r.start, r.end); where.push(`s.created_at>=$${params.length - 1} AND s.created_at<$${params.length}`); }
    if (f.q) { params.push('%' + f.q.toLowerCase() + '%'); where.push(`(LOWER(s.invoice_no) LIKE $${params.length} OR LOWER(COALESCE(s.customer_name,'')) LIKE $${params.length})`); }
    const per = 20, pg = pageNo(c);
    const total = (await db.one(`SELECT COUNT(*) AS n FROM sales s WHERE ${where.join(' AND ')}`, params)).n;
    const rows = await db.q(`SELECT s.*, u.name AS cashier FROM sales s LEFT JOIN users u ON u.id=s.user_id WHERE ${where.join(' AND ')} ORDER BY s.created_at DESC LIMIT ${per} OFFSET ${(pg - 1) * per}`, params);
    c.html(A.salesList(c, rows, total, pg, per, f));
  });

  const loadSale = async (c) => {
    const sale = await db.one('SELECT s.*, u.name AS cashier FROM sales s LEFT JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.store_id=$2', [U.toInt(c.params.id, 0), sid(c)]);
    if (!sale) throw new U.HttpError(404, 'Transaksi tidak ditemukan.');
    return sale;
  };
  app.get('/app/penjualan/:id', ...sub, async (c) => {
    const sale = await loadSale(c);
    const items = await db.q('SELECT * FROM sale_items WHERE sale_id=$1 ORDER BY id', [sale.id]);
    const paper = ['58', '80', 'a4'].includes(c.query.paper) ? c.query.paper : c.store.paper;
    c.html(A.invoice(c, { store: c.store, sale, items, cashier: sale.cashier, paper, autoPrint: c.query.print === '1' && !!c.store.auto_print }));
  });
  app.post('/app/penjualan/:id/batal', ...own, async (c) => {
    const sale = await loadSale(c);
    await db.tx(async (t) => {
      const items = await t.q('SELECT * FROM sale_items WHERE sale_id=$1', [sale.id]);
      for (const i of items) {
        if (!i.product_id) continue;
        const pr = (await t.q('SELECT id,stock FROM products WHERE id=$1 AND store_id=$2', [i.product_id, sale.store_id]))[0];
        if (!pr) continue;
        // kembalikan ke batch (tanggal expired) yang sama dengan saat dijual
        const parts = (await t.q('SELECT expiry_date,qty FROM sale_item_batches WHERE sale_id=$1 AND product_id=$2', [sale.id, i.product_id])).map((u) => ({ e: u.expiry_date, q: u.qty }));
        const sum = parts.reduce((a, x) => a + x.q, 0);
        if (sum < i.qty) parts.push({ e: '', q: i.qty - sum });   // transaksi lama tanpa catatan batch
        let bal = pr.stock;
        for (const x of parts) {
          await BT.addQty(t, sale.store_id, i.product_id, x.e, x.q); bal += x.q;
          await t.q("INSERT INTO stock_movements (store_id,product_id,user_id,type,qty,balance,note,created_at,expiry_date) VALUES ($1,$2,$3,'void',$4,$5,$6,$7,$8)", [sale.store_id, i.product_id, c.user.id, x.q, bal, 'Batal ' + sale.invoice_no, Date.now(), x.e || null]);
        }
        await BT.sync(t, i.product_id);
      }
      await t.q('DELETE FROM sale_item_batches WHERE sale_id=$1', [sale.id]);
      await t.q('DELETE FROM sale_items WHERE sale_id=$1', [sale.id]);
      await t.q('DELETE FROM sales WHERE id=$1', [sale.id]);
    });
    c.flash('success', `Transaksi ${sale.invoice_no} dibatalkan dan stok dikembalikan.`);
    c.redirect('/app/penjualan');
  });

  // ================= Produk =================
  app.get('/app/produk', ...mgr, async (c) => {
    const q = V.str(c.query.q, 60), low = c.query.low === '1', exp = c.query.exp === '1';
    const where = ['store_id=$1']; const params = [sid(c)];
    if (q) { params.push('%' + q.toLowerCase() + '%'); where.push(`(LOWER(name) LIKE $${params.length} OR LOWER(COALESCE(sku,'')) LIKE $${params.length} OR LOWER(COALESCE(barcode,'')) LIKE $${params.length} OR LOWER(COALESCE(category,'')) LIKE $${params.length})`); }
    if (low) where.push('stock<=min_stock');
    if (exp) { params.push(U.addDaysYmd(U.ymd(Date.now()), 30)); where.push(`EXISTS (SELECT 1 FROM stock_batches b WHERE b.product_id=products.id AND b.qty>0 AND b.expiry_date<>'' AND b.expiry_date<=$${params.length})`); }   // kedaluwarsa / ≤ 30 hari
    const per = 25, pg = pageNo(c);
    const total = (await db.one(`SELECT COUNT(*) AS n FROM products WHERE ${where.join(' AND ')}`, params)).n;
    const rows = await db.q(`SELECT ${PRODUCT_COLS} FROM products WHERE ${where.join(' AND ')} ORDER BY name LIMIT ${per} OFFSET ${(pg - 1) * per}`, params);
    const bm = await batchMap(sid(c), rows.map((r) => r.id));
    c.html(A.productList(c, rows, total, pg, per, q, low, exp, bm));
  });
  // Batch stok (per tanggal expired) untuk sekumpulan produk -> { productId: [{id, expiry, qty}] }
  const batchMap = async (s, ids) => {
    const m = {}; if (!ids.length) return m;
    const rows = await db.q(`SELECT id,product_id,expiry_date,qty FROM stock_batches WHERE store_id=$1 AND qty>0 AND product_id IN (${ids.map((n) => Number(n) || 0).join(',')}) ${BT.FEFO.replace('ORDER BY', 'ORDER BY product_id,')}`, [s]);
    for (const b of rows) (m[b.product_id] = m[b.product_id] || []).push({ id: b.id, expiry: b.expiry_date, qty: b.qty });
    return m;
  };
  // Cek barcode (dipakai form produk setelah scan / ketik manual). Hanya pemilik & admin.
  app.get('/app/produk/cek-barcode', ...mgr, async (c) => {
    const code = V.str(c.query.code, 64).replace(/\s+/g, '');
    const p = code && await db.one('SELECT id,name FROM products WHERE store_id=$1 AND barcode=$2 AND id<>$3', [sid(c), code, U.toInt(c.query.except, 0)]);
    c.json({ found: !!p, name: p ? p.name : null });
  });
  app.get('/app/produk/baru', ...mgr, (c) => c.html(A.productForm(c, null, V.takeOld(c))));
  const getProduct = async (c) => {
    const p = await db.one(`SELECT ${PRODUCT_COLS} FROM products WHERE id=$1 AND store_id=$2`, [U.toInt(c.params.id, 0), sid(c)]);
    if (!p) throw new U.HttpError(404, 'Produk tidak ditemukan.');
    return p;
  };
  app.get('/app/produk/:id/edit', ...mgr, async (c) => { const p = await getProduct(c); c.html(A.productForm(c, p, V.takeOld(c), (await batchMap(sid(c), [p.id]))[p.id] || [])); });

  function readProduct(c) {
    const b = c.body;
    const d = { name: V.str(b.name, 150), sku: V.str(b.sku, 50) || null, category: V.str(b.category, 60) || null, unit: V.str(b.unit, 20) || 'pcs' };
    V.need(d.name, 'Nama produk wajib diisi.');
    const cost = U.toInt(b.cost_price, NaN);
    V.need(Number.isFinite(cost) && cost >= 0, 'Harga modal tidak valid.');
    const sellIn = U.toInt(b.sell_price, NaN), marginIn = U.toNum(b.margin_percent, NaN);
    let sell, margin;
    if (Number.isFinite(sellIn) && sellIn > 0) { sell = sellIn; margin = cost > 0 ? Math.round(((sell - cost) / cost) * 10000) / 100 : 0; }
    else if (Number.isFinite(marginIn) && marginIn >= 0) { margin = marginIn; sell = Math.round(cost * (1 + margin / 100)); }
    else V.need(false, 'Isi harga jual atau margin keuntungan.');
    V.need(sell >= 0 && sell <= 9e12, 'Harga jual tidak valid.');
    const min = U.toInt(b.min_stock, 0);
    V.need(min >= 0, 'Batas stok tidak valid.');
    const barcode = V.str(b.barcode, 64).replace(/\s+/g, '') || null;   // kosong = produk tanpa barcode
    V.need(!barcode || /^[A-Za-z0-9._\-\/]{3,64}$/.test(barcode), 'Nomor barcode tidak valid (3–64 karakter huruf/angka).');
    const expiry = U.parseExpiry(b.expiry_date);
    V.need(expiry !== false, 'Tanggal expired tidak valid.');
    return { ...d, barcode, expiry, cost_price: cost, sell_price: sell, margin_percent: margin, min_stock: min, img: V.parseImage(b.image, 400 * 1024, 'Foto produk') };
  }
  const barcodeTaken = async (s, code, exceptId) => code && (await db.one('SELECT id,name FROM products WHERE store_id=$1 AND barcode=$2 AND id<>$3', [s, code, exceptId || 0]));
  const skuTaken = async (s, sku, exceptId) => sku && (await db.one('SELECT id FROM products WHERE store_id=$1 AND sku=$2 AND id<>$3', [s, sku, exceptId || 0]));

  app.post('/app/produk', ...mgr, V.safe(async (c) => {
    const d = readProduct(c), s = sid(c);
    V.need(!(await skuTaken(s, d.sku)), 'SKU sudah dipakai produk lain.');
    const bt = await barcodeTaken(s, d.barcode);
    V.need(!bt, `Barcode ini sudah dipakai produk "${bt && bt.name}".`);
    const plan = await db.one('SELECT max_products FROM plans WHERE id=$1', [c.store.plan_id]);
    if (plan && plan.max_products > 0) V.need((await db.one('SELECT COUNT(*) AS n FROM products WHERE store_id=$1', [s])).n < plan.max_products, `Batas jumlah produk paket Anda (${plan.max_products}) sudah tercapai. Upgrade paket di menu Langganan.`);
    const stock = Math.max(0, U.toInt(c.body.stock, 0));
    const now = Date.now();
    const imgVal = await ST.pack('product', null, d.img);   // Vercel Blob bila aktif, jika tidak di database
    await db.tx(async (t) => {
      const [p] = await t.q(`INSERT INTO products (store_id,sku,name,category,unit,cost_price,margin_percent,sell_price,stock,min_stock,image_data,image_mime,is_active,created_at,updated_at,barcode)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,1,$12,$12,$13) RETURNING id`, [s, d.sku, d.name, d.category, d.unit, d.cost_price, d.margin_percent, d.sell_price, d.min_stock, imgVal, d.img && d.img.mime, now, d.barcode]);
      if (stock > 0) {   // stok awal = batch pertama dengan tanggal expirednya
        await BT.addQty(t, s, p.id, d.expiry || '', stock); await BT.sync(t, p.id);
        await t.q("INSERT INTO stock_movements (store_id,product_id,user_id,type,qty,balance,note,created_at,expiry_date) VALUES ($1,$2,$3,'in',$4,$4,'Stok awal',$5,$6)", [s, p.id, c.user.id, stock, now, d.expiry]);
      }
    });
    c.flash('success', 'Produk disimpan.'); c.redirect('/app/produk');
  }, '/app/produk/baru'));

  app.post('/app/produk/:id', ...mgr, V.safe(async (c) => {
    const p = await getProduct(c), d = readProduct(c), s = sid(c);
    V.need(!(await skuTaken(s, d.sku, p.id)), 'SKU sudah dipakai produk lain.');
    const bt = await barcodeTaken(s, d.barcode, p.id);
    V.need(!bt, `Barcode ini sudah dipakai produk "${bt && bt.name}".`);
    let imgSql = '', params = [d.sku, d.name, d.category, d.unit, d.cost_price, d.margin_percent, d.sell_price, d.min_stock, c.body.is_active ? 1 : 0, Date.now(), p.id, s, d.barcode];
    let oldImg = null;
    if (d.img) { imgSql = ', image_data=$14, image_mime=$15'; params.push(await ST.pack('product', p.id, d.img), d.img.mime); oldImg = (await db.one('SELECT image_data AS d FROM products WHERE id=$1', [p.id])).d; }
    else if (c.body.remove_image) { imgSql = ', image_data=NULL, image_mime=NULL'; oldImg = (await db.one('SELECT image_data AS d FROM products WHERE id=$1', [p.id])).d; }
    await db.q(`UPDATE products SET sku=$1,name=$2,category=$3,unit=$4,cost_price=$5,margin_percent=$6,sell_price=$7,min_stock=$8,is_active=$9,updated_at=$10,barcode=$13${imgSql} WHERE id=$11 AND store_id=$12`, params);
    await ST.remove(oldImg);   // hapus file lama di Blob (bila ada)
    c.flash('success', 'Produk diperbarui.'); c.redirect('/app/produk');
  }, (c) => `/app/produk/${c.params.id}/edit`));

  app.post('/app/produk/:id/hapus', ...own, async (c) => {
    const p = await getProduct(c);
    const used = await db.one('SELECT id FROM sale_items WHERE product_id=$1 LIMIT 1', [p.id]);
    if (used) { await db.q('UPDATE products SET is_active=0, updated_at=$1 WHERE id=$2', [Date.now(), p.id]); c.flash('info', 'Produk sudah pernah terjual, jadi dinonaktifkan (riwayat tetap aman).'); }
    else { await db.q('DELETE FROM stock_movements WHERE product_id=$1', [p.id]); await db.q('DELETE FROM stock_batches WHERE product_id=$1', [p.id]); await db.q('DELETE FROM products WHERE id=$1', [p.id]); c.flash('success', 'Produk dihapus.'); }
    c.redirect('/app/produk');
  });

  // ================= Stok =================
  // Stok dikelola PER TANGGAL EXPIRED (batch): tambah stok = masuk ke batch tanggal itu (dibuat bila belum ada),
  // kurangi / set jumlah = pilih batch tertentu (kurangi tanpa pilihan = otomatis yang paling dekat expired).
  async function adjustStock(c, productId, back) {
    const type = ['in', 'out', 'set'].includes(c.body.type) ? c.body.type : 'in';
    const qty = U.toInt(c.body.qty, NaN);
    V.need(Number.isFinite(qty) && qty >= 0 && qty < 1e9, 'Jumlah tidak valid.');
    V.need(type === 'set' || qty > 0, 'Jumlah harus lebih dari 0.');
    const note = V.str(c.body.note, 150) || null, s = sid(c);
    const exp = U.parseExpiry(c.body.expiry_date);
    V.need(exp !== false, 'Tanggal expired tidak valid.');
    const batchId = U.toInt(c.body.batch_id, 0);
    const name = await db.tx(async (t) => {
      const p = (await t.q('SELECT id,name,stock FROM products WHERE id=$1 AND store_id=$2' + db.forUpdate, [productId, s]))[0];
      V.need(p, 'Produk tidak ditemukan.');
      const rows = await t.q(`SELECT id,expiry_date,qty FROM stock_batches WHERE product_id=$1 AND qty>0 ${BT.FEFO}`, [p.id]);
      const moves = [];   // {d: perubahan, e: tanggal expired}
      if (type === 'in') { await BT.addQty(t, s, p.id, exp || '', qty); moves.push({ d: qty, e: exp || '' }); }
      else if (type === 'out') {
        if (batchId) {
          const b = rows.find((x) => x.id === batchId); V.need(b, 'Tanggal expired (batch) tidak ditemukan.');
          V.need(b.qty >= qty, `Stok untuk tanggal expired ini hanya ${b.qty}.`);
          await BT.takeBatch(t, b.id, qty); moves.push({ d: -qty, e: b.expiry_date });
        } else {
          V.need(p.stock >= qty, `Stok tidak boleh minus (stok saat ini ${p.stock}).`);
          const taken = await BT.takeFefo(t, p.id, qty); V.need(taken, 'Stok tidak cukup.');
          for (const tk of taken) moves.push({ d: -tk.qty, e: tk.expiry });
        }
      } else {
        const b = batchId ? rows.find((x) => x.id === batchId) : rows.length <= 1 ? rows[0] : null;
        V.need(batchId ? b : rows.length <= 1, 'Pilih tanggal expired (batch) yang jumlahnya akan diatur.');
        if (b) { if (qty !== b.qty) { await t.q('UPDATE stock_batches SET qty=$1, updated_at=$2 WHERE id=$3', [qty, Date.now(), b.id]); moves.push({ d: qty - b.qty, e: b.expiry_date }); } }
        else if (qty > 0) { await BT.addQty(t, s, p.id, '', qty); moves.push({ d: qty, e: '' }); }
      }
      let bal = p.stock;
      await BT.sync(t, p.id);
      for (const m of moves) {
        bal += m.d;
        await t.q('INSERT INTO stock_movements (store_id,product_id,user_id,type,qty,balance,note,created_at,expiry_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [s, p.id, c.user.id, type === 'set' ? 'adjust' : type, m.d, bal, note, Date.now(), m.e || null]);
      }
      return p.name;
    });
    c.flash('success', `Stok ${name} diperbarui.`);
    c.redirect(back);
  }
  app.post('/app/produk/:id/stok', ...mgr, V.safe((c) => adjustStock(c, U.toInt(c.params.id, 0), '/app/produk'), '/app/produk'));
  app.post('/app/stok', ...mgr, V.safe((c) => adjustStock(c, U.toInt(c.body.product_id, 0), '/app/stok'), '/app/stok'));
  app.get('/app/stok', ...mgr, async (c) => {
    const s = sid(c), per = 30, pg = pageNo(c), bper = 30, bpg = Math.max(1, U.toInt(c.query.bp, 1));
    const [products, low, total, expiring, btotal, allBatches] = await Promise.all([
      db.q('SELECT id,name,stock FROM products WHERE store_id=$1 AND is_active=1 ORDER BY name', [s]),
      db.q('SELECT name,stock,unit FROM products WHERE store_id=$1 AND is_active=1 AND stock<=min_stock ORDER BY stock LIMIT 15', [s]),
      db.one('SELECT COUNT(*) AS n FROM stock_movements WHERE store_id=$1', [s]),
      db.q(`SELECT p.name,p.unit,b.qty AS stock,b.expiry_date FROM stock_batches b JOIN products p ON p.id=b.product_id WHERE b.store_id=$1 AND p.is_active=1 AND b.qty>0 AND b.expiry_date<>'' AND b.expiry_date<=$2 ORDER BY b.expiry_date, p.name LIMIT 15`, [s, U.addDaysYmd(U.ymd(Date.now()), 30)]),
      db.one('SELECT COUNT(*) AS n FROM stock_batches b JOIN products p ON p.id=b.product_id WHERE b.store_id=$1 AND p.is_active=1 AND b.qty>0', [s]),
      db.q(`SELECT id,product_id,expiry_date,qty FROM stock_batches WHERE store_id=$1 AND qty>0 ${BT.FEFO.replace('ORDER BY', 'ORDER BY product_id,')}`, [s]),
    ]);
    const batches = await db.q(`SELECT b.id,b.product_id,b.expiry_date,b.qty,p.name,p.unit,p.stock FROM stock_batches b JOIN products p ON p.id=b.product_id WHERE b.store_id=$1 AND p.is_active=1 AND b.qty>0 ORDER BY p.name, CASE WHEN b.expiry_date='' THEN 1 ELSE 0 END, b.expiry_date LIMIT ${bper} OFFSET ${(bpg - 1) * bper}`, [s]);
    const moves = await db.q(`SELECT m.*, p.name AS product_name, u.name AS user_name FROM stock_movements m LEFT JOIN products p ON p.id=m.product_id LEFT JOIN users u ON u.id=m.user_id WHERE m.store_id=$1 ORDER BY m.created_at DESC, m.id DESC LIMIT ${per} OFFSET ${(pg - 1) * per}`, [s]);
    c.html(A.stockPage(c, { products, low, moves, total: total.n, pageNo: pg, per, expiring, batches, btotal: btotal.n, bpg, bper, allBatches }));
  });

  // ================= Laporan =================
  app.get('/app/laporan', ...own, async (c) => {
    c.html(B.reports(c, await S.buildReport(sid(c), ['daily', 'monthly', 'yearly'].includes(c.query.type) ? c.query.type : 'daily', c.query.period)));
  });
  app.get('/app/laporan/export', ...own, async (c) => {
    const r = await S.buildReport(sid(c), ['daily', 'monthly', 'yearly'].includes(c.query.type) ? c.query.type : 'daily', c.query.period);
    const n = r.sales.length, last = Math.max(2, n + 1);
    const H = (a) => a.map((v) => ({ v, s: 1 }));
    const trx = [H(['Tanggal', 'Invoice', 'Kasir', 'Pelanggan', 'Metode', 'Subtotal', 'Diskon', 'Total (bersih)', 'Modal (HPP)', 'Keuntungan'])];
    r.sales.forEach((x, i) => {
      const row = i + 2;
      trx.push([U.fmtDateTime(x.created_at), x.invoice_no, x.cashier || '', x.customer_name || '', A.METHODS[x.payment_method] || x.payment_method,
        { v: x.subtotal, s: 2 }, { v: x.discount_amount, s: 2 }, { v: x.total, f: `F${row}-G${row}`, s: 2 }, { v: x.total_cost, s: 2 }, { v: x.profit, f: `H${row}-I${row}`, s: 2 }]);
    });
    const sum = (colL, v) => ({ v, f: `SUM(${colL}2:${colL}${last})`, s: 3 });
    trx.push([{ v: 'TOTAL', s: 4 }, '', '', '', '', sum('F', r.sum.subtotal), sum('G', r.sum.discount), sum('H', r.sum.total), sum('I', r.sum.cost), sum('J', r.sum.profit)]);
    if (n === 0) trx.splice(1, 0, []); // periode kosong: sisakan 1 baris agar rumus SUM valid
    const m = Math.max(2, r.items.length + 1);
    const det = [H(['Tanggal', 'Invoice', 'Produk', 'Qty', 'Harga jual', 'Modal / unit', 'Subtotal', 'Total modal', 'Laba kotor'])];
    r.items.forEach((i, k) => {
      const row = k + 2;
      det.push([U.fmtDateTime(i.sold_at), i.invoice_no, i.name, { v: i.qty, s: 2 }, { v: i.price, s: 2 }, { v: i.cost, s: 2 }, { v: i.subtotal, f: `D${row}*E${row}`, s: 2 }, { v: i.cost * i.qty, f: `D${row}*F${row}`, s: 2 }, { v: i.subtotal - i.cost * i.qty, f: `G${row}-H${row}`, s: 2 }]);
    });
    if (!r.items.length) det.push([]);
    const dsum = (colL, v) => ({ v, f: `SUM(${colL}2:${colL}${m})`, s: 3 });
    det.push([{ v: 'TOTAL', s: 4 }, '', '', dsum('D', r.items.reduce((a, i) => a + i.qty, 0)), '', '', dsum('G', r.items.reduce((a, i) => a + i.subtotal, 0)), dsum('H', r.items.reduce((a, i) => a + i.cost * i.qty, 0)), dsum('I', r.items.reduce((a, i) => a + i.subtotal - i.cost * i.qty, 0))]);
    const ring = [H(['Keterangan', 'Nilai']), ['Toko', c.store.name], ['Periode', r.label],
      ['Jumlah transaksi', { v: n, f: `COUNTA(Transaksi!B2:B${last})`, s: 2 }],
      ['Penjualan kotor (subtotal)', { v: r.sum.subtotal, f: `SUM(Transaksi!F2:F${last})`, s: 2 }],
      ['Total diskon', { v: r.sum.discount, f: `SUM(Transaksi!G2:G${last})`, s: 2 }],
      ['Penjualan bersih', { v: r.sum.total, f: `SUM(Transaksi!H2:H${last})`, s: 2 }],
      ['Total modal (HPP)', { v: r.sum.cost, f: `SUM(Transaksi!I2:I${last})`, s: 2 }],
      [{ v: 'Total keuntungan', s: 4 }, { v: r.sum.profit, f: `SUM(Transaksi!J2:J${last})`, s: 3 }],
      ['Margin keuntungan', { v: r.sum.margin, f: 'IF(B7=0,0,B9/B7)', s: 5 }]];
    const file = buildXlsx([{ name: 'Ringkasan', rows: ring, widths: [30, 26] }, { name: 'Transaksi', rows: trx, widths: [17, 18, 16, 18, 12, 14, 12, 15, 14, 14] }, { name: 'Detail Item', rows: det, widths: [17, 18, 28, 8, 14, 14, 14, 14, 14] }]);
    c.file(file, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', { 'Content-Disposition': `attachment; filename="laporan-${r.type}-${r.period}.xlsx"` });
  });

  // ================= Pengaturan toko =================
  const fullStore = (c) => db.one('SELECT id,name,address,phone,logo_mime,instagram,facebook,tiktok,whatsapp,website,footer_note,paper,auto_print FROM stores WHERE id=$1', [sid(c)]);
  app.get('/app/pengaturan', ...own, async (c) => c.html(B.settings(c, await fullStore(c), V.takeOld(c))));
  app.post('/app/pengaturan', ...own, V.safe(async (c) => {
    const b = c.body;
    const d = { name: V.str(b.name, 100), address: V.str(b.address, 200), phone: V.str(b.phone, 30), instagram: V.str(b.instagram, 80), facebook: V.str(b.facebook, 80), tiktok: V.str(b.tiktok, 80), whatsapp: V.str(b.whatsapp, 30), website: V.str(b.website, 120), footer_note: V.str(b.footer_note, 160) };
    V.need(d.name, 'Nama toko wajib diisi.');
    const paper = ['58', '80', 'a4'].includes(b.paper) ? b.paper : '80';
    const logo = V.parseImage(b.logo, 250 * 1024, 'Logo');
    const params = [d.name, d.address, d.phone, d.instagram, d.facebook, d.tiktok, d.whatsapp, d.website, d.footer_note, paper, b.auto_print ? 1 : 0, sid(c)];
    let logoSql = '';
    let oldLogo = null;
    if (logo) { logoSql = ', logo_data=$13, logo_mime=$14'; params.push(await ST.pack('logo', sid(c), logo), logo.mime); oldLogo = (await db.one('SELECT logo_data AS d FROM stores WHERE id=$1', [sid(c)])).d; }
    else if (b.remove_logo) { logoSql = ', logo_data=NULL, logo_mime=NULL'; oldLogo = (await db.one('SELECT logo_data AS d FROM stores WHERE id=$1', [sid(c)])).d; }
    await db.q(`UPDATE stores SET name=$1,address=$2,phone=$3,instagram=$4,facebook=$5,tiktok=$6,whatsapp=$7,website=$8,footer_note=$9,paper=$10,auto_print=$11${logoSql} WHERE id=$12`, params);
    await ST.remove(oldLogo);
    c.flash('success', 'Pengaturan toko disimpan.'); c.redirect('/app/pengaturan');
  }, '/app/pengaturan'));
  app.get('/app/pengaturan/contoh', ...own, async (c) => {
    const store = await fullStore(c);
    const items = [{ name: 'Kopi Susu', qty: 2, price: 18000, subtotal: 36000 }, { name: 'Roti Bakar Coklat', qty: 1, price: 15000, subtotal: 15000 }];
    const sale = { invoice_no: 'INV-CONTOH-0001', created_at: Date.now(), customer_name: 'Pelanggan Contoh', subtotal: 51000, discount_type: 'percent', discount_value: 10, discount_amount: 5100, total: 45900, paid: 50000, change_amount: 4100, payment_method: 'tunai' };
    const paper = ['58', '80', 'a4'].includes(c.query.paper) ? c.query.paper : store.paper;
    c.html(A.invoice(c, { store, sale, items, cashier: c.user.name, paper, autoPrint: false, sample: true }));
  });

  // ================= Stok opname =================
  // Pemilik & admin menghitung stok fisik; selisih terhadap stok sistem dinilai dengan HARGA MODAL (rugi / lebih).
  const opCode = async (t, s) => {
    const day = U.ymd(Date.now()).replace(/-/g, '').slice(2);
    const n = (await t.q('SELECT COUNT(*) AS n FROM stock_opnames WHERE store_id=$1 AND code LIKE $2', [s, `OPN${day}-%`]))[0].n;
    return { day, n };
  };
  app.get('/app/opname', ...mgr, async (c) => {
    const s = sid(c), per = 20, pg = pageNo(c);
    const total = (await db.one('SELECT COUNT(*) AS n FROM stock_opnames WHERE store_id=$1', [s])).n;
    const rows = await db.q(`SELECT o.*, u.name AS user_name FROM stock_opnames o LEFT JOIN users u ON u.id=o.user_id WHERE o.store_id=$1 ORDER BY o.created_at DESC, o.id DESC LIMIT ${per} OFFSET ${(pg - 1) * per}`, [s]);
    c.html(A.opnameList(c, rows, total, pg, per));
  });
  app.get('/app/opname/baru', ...mgr, async (c) => {
    const rows = await db.q('SELECT id,name,sku,barcode,category,unit,stock,cost_price FROM products WHERE store_id=$1 AND is_active=1 ORDER BY name', [sid(c)]);
    c.html(A.opnameForm(c, rows, await batchMap(sid(c), rows.map((r) => r.id)), V.takeOld(c)));
  });
  // Opname dihitung PER BATCH (produk + tanggal expired): tiap tanggal expired punya stok sistem & stok fisik sendiri.
  app.post('/app/opname', ...mgr, V.safe(async (c) => {
    const s = sid(c), b = c.body, entries = [];   // {batchId?, pid?, exp?, counted}
    const num = (v) => { const n = U.toInt(v, NaN); V.need(Number.isFinite(n) && n >= 0 && n < 1e9, 'Ada jumlah stok fisik yang tidak valid (harus angka 0 atau lebih).'); return n; };
    const news = {};
    for (const [k, v] of Object.entries(b)) {
      let m;
      if ((m = /^c_(\d+)$/.exec(k))) { if (String(v).trim() !== '') entries.push({ batchId: +m[1], counted: num(v) }); }
      else if ((m = /^c0_(\d+)$/.exec(k))) { if (String(v).trim() !== '') entries.push({ pid: +m[1], exp: '', counted: num(v) }); }
      else if ((m = /^n([dc])_(\d+)_(\d+)$/.exec(k))) { const key = m[2] + '_' + m[3]; (news[key] = news[key] || { pid: +m[2] })[m[1]] = v; }
    }
    for (const n of Object.values(news)) {
      if (String(n.c ?? '').trim() === '') continue;
      const exp = U.parseExpiry(n.d); V.need(exp !== false, 'Tanggal expired pada baris tambahan tidak valid.');
      entries.push({ pid: n.pid, exp: exp || '', counted: num(n.c), added: true });
    }
    V.need(entries.length > 0, 'Isi minimal satu baris yang sudah dihitung.');
    const note = V.str(b.note, 150) || null;
    let id = null, code = '';
    for (let attempt = 0; attempt < 4 && !id; attempt++) {
      try {
        id = await db.tx(async (t) => {
          const { day, n } = await opCode(t, s);
          code = `OPN${day}-${String(n + 1 + attempt).padStart(3, '0')}`;
          const now = Date.now(), items = [], seen = new Set(), touched = new Set();
          let loss = 0, gain = 0, diffItems = 0;
          for (const e of entries) {
            let pid = e.pid, exp = e.exp, batch = null;
            if (e.batchId) {
              batch = (await t.q('SELECT id,product_id,expiry_date,qty FROM stock_batches WHERE id=$1 AND store_id=$2', [e.batchId, s]))[0];
              if (!batch) continue;
              pid = batch.product_id; exp = batch.expiry_date;
            }
            const p = (await t.q('SELECT id,name,unit,stock,cost_price FROM products WHERE id=$1 AND store_id=$2' + db.forUpdate, [pid, s]))[0];
            if (!p) continue;
            const key = pid + '|' + exp; V.need(!seen.has(key), `Tanggal expired ${exp ? U.fmtYmd(exp) : '(tanpa expired)'} untuk "${p.name}" terisi dua kali. Isi pada satu baris saja.`); seen.add(key);
            if (!batch) batch = (await t.q('SELECT id,product_id,expiry_date,qty FROM stock_batches WHERE product_id=$1 AND expiry_date=$2', [pid, exp]))[0];
            V.need(!(e.added && batch && batch.qty > 0), `Tanggal expired ${U.fmtYmd(exp)} untuk "${p.name}" sudah ada di daftar. Isi pada baris yang sudah ada.`);
            const system = batch ? batch.qty : 0, diff = e.counted - system, val = diff * p.cost_price;
            if (diff < 0) loss += -val; else if (diff > 0) gain += val;
            if (diff !== 0) diffItems++;
            items.push({ p, exp, system, counted: e.counted, diff, val, batch });
          }
          V.need(items.length > 0, 'Produk yang dihitung tidak ditemukan.');
          const [op] = await t.q('INSERT INTO stock_opnames (store_id,user_id,code,note,item_count,diff_items,loss_value,gain_value,net_value,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
            [s, c.user.id, code, note, items.length, diffItems, loss, gain, gain - loss, now]);
          for (const it of items) {
            const { p, exp, system, counted, diff, val, batch } = it;
            await t.q('INSERT INTO stock_opname_items (opname_id,product_id,name,unit,system_qty,counted_qty,diff_qty,cost,diff_value,expiry_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [op.id, p.id, p.name, p.unit, system, counted, diff, p.cost_price, val, exp]);
            if (diff === 0) continue;
            if (batch) await t.q('UPDATE stock_batches SET qty=$1, updated_at=$2 WHERE id=$3', [counted, now, batch.id]);
            else await BT.addQty(t, s, p.id, exp, counted);
            const total = await BT.sync(t, p.id);
            await t.q("INSERT INTO stock_movements (store_id,product_id,user_id,type,qty,balance,note,created_at,expiry_date) VALUES ($1,$2,$3,'opname',$4,$5,$6,$7,$8)", [s, p.id, c.user.id, diff, total, 'Opname ' + code, now, exp || null]);
          }
          return op.id;
        });
      } catch (e) {
        if (/unique|duplicate/i.test(String(e.message)) && attempt < 3 && !/stock_batches|batches_prod_exp/i.test(String(e.message))) continue;
        throw e;
      }
    }
    c.flash('success', `Stok opname ${code} disimpan dan stok sistem sudah disesuaikan.`);
    c.redirect('/app/opname/' + id);
  }, '/app/opname/baru'));
  const getOpname = async (c) => {
    const o = await db.one('SELECT o.*, u.name AS user_name FROM stock_opnames o LEFT JOIN users u ON u.id=o.user_id WHERE o.id=$1 AND o.store_id=$2', [U.toInt(c.params.id, 0), sid(c)]);
    if (!o) throw new U.HttpError(404, 'Data opname tidak ditemukan.');
    return o;
  };
  app.get('/app/opname/:id', ...mgr, async (c) => {
    const o = await getOpname(c);
    c.html(A.opnameShow(c, o, await db.q('SELECT * FROM stock_opname_items WHERE opname_id=$1 ORDER BY name, expiry_date', [o.id])));
  });
  app.get('/app/opname/:id/export', ...mgr, async (c) => {
    const o = await getOpname(c), items = await db.q('SELECT * FROM stock_opname_items WHERE opname_id=$1 ORDER BY name, expiry_date', [o.id]);
    const H = (a) => a.map((v) => ({ v, s: 1 })), n = items.length, last = Math.max(2, n + 1);
    const rows = [H(['Produk', 'Tanggal expired', 'Satuan', 'Stok sistem', 'Stok fisik', 'Selisih (qty)', 'Harga modal', 'Selisih (Rp)', 'Keterangan'])];
    items.forEach((i, k) => { const r = k + 2; rows.push([i.name, i.expiry_date ? U.fmtYmd(i.expiry_date) : 'Tanpa expired', i.unit || '', { v: i.system_qty, s: 2 }, { v: i.counted_qty, s: 2 }, { v: i.diff_qty, f: `E${r}-D${r}`, s: 2 }, { v: i.cost, s: 2 }, { v: i.diff_value, f: `F${r}*G${r}`, s: 2 }, i.diff_qty < 0 ? 'Rugi (kurang)' : i.diff_qty > 0 ? 'Lebih' : 'Sesuai']); });
    if (!n) rows.push([]);
    rows.push([{ v: 'TOTAL SELISIH', s: 4 }, '', '', '', '', '', '', { v: o.net_value, f: `SUM(H2:H${last})`, s: 3 }, { v: o.net_value < 0 ? 'RUGI' : o.net_value > 0 ? 'LEBIH' : 'SESUAI', s: 4 }]);
    const info = [H(['Keterangan', 'Nilai']), ['Toko', c.store.name], ['Kode opname', o.code], ['Tanggal', U.fmtDateTime(o.created_at)], ['Petugas', o.user_name || ''], ['Catatan', o.note || ''],
      ['Total rugi (kurang stok)', { v: o.loss_value, s: 2 }], ['Total lebih (stok bertambah)', { v: o.gain_value, s: 2 }], [{ v: 'Selisih bersih', s: 4 }, { v: o.net_value, s: 3 }]];
    const file = buildXlsx([{ name: 'Ringkasan', rows: info, widths: [30, 26] }, { name: 'Detail', rows, widths: [28, 16, 10, 12, 12, 13, 14, 16, 16] }]);
    c.file(file, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', { 'Content-Disposition': `attachment; filename="opname-${o.code}.xlsx"` });
  });

  // ================= Akun admin & kasir =================
  // Admin: bisa kelola produk/stok/opname, scan barcode, merangkap kasir; TIDAK bisa perpanjang langganan / ganti password sendiri.
  // Password admin hanya diubah pemilik (langsung, tanpa persetujuan developer). Kasir tetap lewat persetujuan developer.
  const KINDS = {
    admin: { role: 'admin', base: '/app/akun-admin', col: 'max_admins', noun: 'admin', Noun: 'Admin' },
    cashier: { role: 'cashier', base: '/app/akun-kasir', col: 'max_cashiers', noun: 'kasir', Noun: 'Kasir' },
  };
  for (const cfg of Object.values(KINDS)) {
    const count = async (c) => (await db.one('SELECT COUNT(*) AS n FROM users WHERE store_id=$1 AND role=$2', [sid(c), cfg.role])).n;
    const get = async (c) => {
      const u = await db.one('SELECT id,name,email,phone,is_active FROM users WHERE id=$1 AND store_id=$2 AND role=$3', [U.toInt(c.params.id, 0), sid(c), cfg.role]);
      if (!u) throw new U.HttpError(404, 'Akun tidak ditemukan.');
      return u;
    };
    app.get(cfg.base, ...own, async (c) => {
      const rows = await db.q('SELECT id,name,email,phone,is_active FROM users WHERE store_id=$1 AND role=$2 ORDER BY name', [sid(c), cfg.role]);
      c.html(B.accounts(c, cfg, rows, await db.one('SELECT * FROM plans WHERE id=$1', [c.store.plan_id])));
    });
    app.get(cfg.base + '/baru', ...own, (c) => c.html(B.accountForm(c, cfg, null, V.takeOld(c))));
    app.get(cfg.base + '/:id/edit', ...own, async (c) => c.html(B.accountForm(c, cfg, await get(c), V.takeOld(c))));
    app.post(cfg.base, ...own, V.safe(async (c) => {
      const b = c.body, email = V.str(b.email, 150).toLowerCase(), name = V.str(b.name, 100), phone = V.str(b.phone, 20);
      V.need(name, 'Nama wajib diisi.'); V.need(U.validEmail(email), 'Format email tidak valid.');
      V.need(!phone || U.validPhone(phone), 'Nomor HP tidak valid.');
      V.need(String(b.password || '').length >= 8, 'Password minimal 8 karakter.');
      V.need(!(await db.one('SELECT id FROM users WHERE email=$1', [email])), 'Email sudah dipakai akun lain.');
      const plan = await db.one(`SELECT ${cfg.col} AS lim FROM plans WHERE id=$1`, [c.store.plan_id]);
      V.need(!(plan && plan.lim > 0 && (await count(c)) >= plan.lim), `Batas akun ${cfg.noun} paket Anda (${plan && plan.lim}) sudah tercapai. Upgrade paket di menu Langganan.`);
      await db.q('INSERT INTO users (store_id,name,email,phone,password,role,is_active,created_at) VALUES ($1,$2,$3,$4,$5,$6,1,$7)', [sid(c), name, email, phone ? U.normalizePhone(phone) : null, hashPassword(b.password), cfg.role, Date.now()]);
      c.flash('success', `Akun ${cfg.noun} dibuat.`); c.redirect(cfg.base);
    }, cfg.base + '/baru'));
    app.post(cfg.base + '/:id', ...own, V.safe(async (c) => {
      const u = await get(c), name = V.str(c.body.name, 100), phone = V.str(c.body.phone, 20);
      V.need(name, 'Nama wajib diisi.'); V.need(!phone || U.validPhone(phone), 'Nomor HP tidak valid.');
      const np = String(c.body.new_password || '');
      if (cfg.role === 'admin' && np) V.need(np.length >= 8, 'Password baru admin minimal 8 karakter.');
      await db.q('UPDATE users SET name=$1, phone=$2, is_active=$3 WHERE id=$4 AND store_id=$5', [name, phone ? U.normalizePhone(phone) : null, c.body.is_active ? 1 : 0, u.id, sid(c)]);
      if (cfg.role === 'admin' && np) await db.q('UPDATE users SET password=$1 WHERE id=$2 AND store_id=$3', [hashPassword(np), u.id, sid(c)]);
      c.flash('success', `Akun ${cfg.noun} diperbarui${cfg.role === 'admin' && np ? ' dan password diganti' : ''}.`); c.redirect(cfg.base);
    }, (c) => `${cfg.base}/${c.params.id}/edit`));
    app.post(cfg.base + '/:id/hapus', ...own, async (c) => {
      const u = await get(c);
      const used = (await db.one('SELECT id FROM sales WHERE user_id=$1 LIMIT 1', [u.id])) || (await db.one('SELECT id FROM stock_movements WHERE user_id=$1 LIMIT 1', [u.id])) || (await db.one('SELECT id FROM stock_opnames WHERE user_id=$1 LIMIT 1', [u.id]));
      if (used) {
        await db.q('UPDATE users SET is_active=0 WHERE id=$1', [u.id]);
        c.flash('info', `Akun ${cfg.noun} ini punya riwayat kerja, jadi dinonaktifkan (tidak dihapus).`);
      } else { await db.q('DELETE FROM password_requests WHERE user_id=$1', [u.id]); await db.q('DELETE FROM users WHERE id=$1', [u.id]); c.flash('success', `Akun ${cfg.noun} dihapus.`); }
      c.redirect(cfg.base);
    });
  }
};
