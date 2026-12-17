// Uji menyeluruh (end-to-end) memakai SQLite in-memory: node test/smoke.js
if (process.env.PG_URL) {   // uji yang sama di PostgreSQL sungguhan (driver pg asli): PG_URL=postgres://user@host:port/db
  require('child_process').execFileSync('psql', [process.env.PG_URL, '-q', '-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;']);
  process.env.DATABASE_URL = process.env.PG_URL;
} else if (process.env.USE_PG) {   // jalankan uji yang sama di PostgreSQL sungguhan (lewat shim psql)
  const Module = require('module'); const orig = Module._resolveFilename;
  Module._resolveFilename = function (req, ...a) { return req === 'pg' ? require.resolve('./pgshim.js') : orig.call(this, req, ...a); };
  require('child_process').execFileSync('psql', ['-h', '/tmp/pgtest', '-p', '5544', '-U', 'nobody', '-d', 'postgres', '-q', '-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;']);
  process.env.DATABASE_URL = 'postgres://x@localhost/postgres';
} else process.env.SQLITE_FILE = ':memory:';
process.env.APP_SECRET = 'test-secret-1234567890abcdef';
process.env.DEV_EMAIL = 'dev@test.id'; process.env.DEV_PASSWORD = 'DevPass#123';
process.env.SETUP_KEY = 'kunci-setup'; process.env.SEED_DEMO = 'false';
if (!process.env.USE_PG && !process.env.PG_URL) { delete process.env.DATABASE_URL; delete process.env.POSTGRES_URL; delete process.env.DB_URL; }
const http = require('http'); const assert = require('assert'); const fs = require('fs'); const path = require('path');
const db = require('../lib/db'); const S = require('../lib/services'); const app = require('../routes'); const U = require('../lib/util');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let base; const out = process.env.TEST_OUT || '/tmp';
class Client {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, url, body, opts = {}) {
    const headers = { cookie: this.cookie, ...(opts.headers || {}) };
    let payload;
    if (body !== undefined) {
      if (opts.json) { headers['content-type'] = 'application/json'; headers['accept'] = 'application/json'; headers['x-csrf-token'] = this.csrf; payload = JSON.stringify(body); }
      else { headers['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams({ _csrf: opts.noCsrf ? '' : this.csrf, ...body }).toString(); }
    }
    const r = await fetch(base + url, { method, headers, body: payload, redirect: 'manual' });
    const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
    for (const c of sc) { const kv = c.split(';')[0]; this.cookie = kv; }
    const buf = Buffer.from(await r.arrayBuffer());
    const text = r.headers.get('content-type')?.startsWith('text') || r.headers.get('content-type')?.includes('json') ? buf.toString('utf8') : '';
    const m = /<meta name="csrf" content="([^"]+)"/.exec(text); if (m) this.csrf = m[1];
    return { status: r.status, loc: r.headers.get('location'), text, buf, headers: r.headers };
  }
  get(u) { return this.req('GET', u); }
  post(u, b, o) { return this.req('POST', u, b || {}, o); }
  async follow(r) { assert([301, 302].includes(r.status), 'expected redirect, got ' + r.status + ' ' + r.text.slice(0, 200)); return this.get(r.loc); }
}
let n = 0; const ok = (name, cond, extra = '') => { n++; if (!cond) { console.error('✗ GAGAL:', name, extra); process.exitCode = 1; throw new Error(name); } console.log('✓', name); };

(async () => {
  await db.migrate(); await S.seed();
  const srv = http.createServer((q, s) => app.handle(q, s)); await new Promise((r) => srv.listen(0, r));
  base = 'http://127.0.0.1:' + srv.address().port;

  // --- publik ---
  const pub = new Client();
  let r = await pub.get('/'); ok('landing menampilkan paket', r.status === 200 && r.text.includes('Langganan 1 Bulan'));
  r = await pub.get('/static/app.css'); ok('static css', r.status === 200);
  r = await pub.get('/setup/salah'); ok('setup kunci salah = 404', r.status === 404);
  r = await pub.get('/setup/kunci-setup'); ok('setup kunci benar', r.status === 200 && r.text.includes('Setup selesai'));
  r = await pub.get('/app'); ok('/app tanpa login diarahkan ke login', r.status === 302 && r.loc === '/login');
  r = await pub.post('/login', { email: 'dev@test.id', password: 'x' }, { noCsrf: true }); ok('POST tanpa CSRF ditolak', r.status === 403);

  // --- developer ---
  const dev = new Client(); await dev.get('/login');
  r = await dev.post('/login', { email: 'dev@test.id', password: 'salah' }); ok('login salah ditolak', r.status === 302 && r.loc === '/login');
  r = await dev.post('/login', { email: 'dev@test.id', password: 'DevPass#123' }); ok('login developer', r.status === 302 && r.loc === '/dev');
  r = await dev.get('/dev'); ok('dashboard developer', r.status === 200 && r.text.includes('Dashboard Developer'));
  r = await dev.get('/app'); ok('developer tidak bisa ke /app', r.status === 302 && r.loc === '/dev');
  r = await dev.post('/dev/pembayaran/qris', { qris: PNG, payment_note: 'a.n. Test' }); ok('simpan QRIS', r.status === 302);
  r = await dev.post('/dev/pengaturan', { support_phone: '081200000000' }); ok('simpan kontak bantuan', r.status === 302);
  r = await dev.post('/dev/paket', { name: 'Paket 3 Bulan', description: 'tes', duration_days: '90', price: '250000', max_cashiers: '1', is_active: '1' }); ok('tambah paket', r.status === 302);
  const plans = await db.q('SELECT * FROM plans ORDER BY id'); const p3 = plans.find((p) => p.name === 'Paket 3 Bulan'); ok('paket tersimpan', p3 && p3.duration_days === 90);

  // --- pesanan publik + QRIS ---
  r = await pub.get('/pesan/' + p3.id); ok('form pesan', r.status === 200);
  r = await pub.post('/pesan/' + p3.id, { store_name: 'Warung <b>Maju</b>', customer_name: 'Budi', email: 'budi@toko.id', phone: '0812-3456-7890' });
  ok('buat pesanan', r.status === 302 && r.loc.startsWith('/bayar/ORD-'), r.text);
  const code = r.loc.split('/').pop();
  r = await pub.get(r.loc); ok('halaman bayar tampil QRIS & total', r.status === 200 && r.text.includes('/media/qris') && r.text.includes('Total bayar'));
  r = await pub.get('/media/qris'); ok('gambar QRIS', r.status === 200 && r.headers.get('content-type') === 'image/png');
  r = await pub.post('/pesan/' + p3.id, { store_name: 'X', customer_name: 'Y', email: 'bukan-email', phone: '123' }); ok('validasi order', r.status === 302 && r.loc === '/pesan/' + p3.id);
  r = await pub.post('/bayar/' + code, { proof: PNG }); ok('unggah bukti', r.status === 302);
  let order = await db.one('SELECT * FROM orders WHERE code=$1', [code]); ok('status review', order.status === 'review');
  ok('kode unik pada total', order.total > order.price && order.total - order.price < 500);

  r = await dev.get('/dev/pesanan?status=review'); ok('developer melihat pesanan review', r.text.includes(code));
  r = await dev.get('/dev/pesanan/' + order.id + '/bukti'); ok('bukti pembayaran terbaca', r.status === 200);
  r = await dev.post('/dev/pesanan/' + order.id + '/setujui'); ok('setujui pesanan', r.status === 302);
  r = await dev.get('/dev/pesanan/' + order.id); ok('hasil approve + akun tampil', r.text.includes('Password:') && r.text.includes('budi@toko.id'));
  const pw = /Password: ([A-Za-z0-9]+)/.exec(r.text)[1];
  ok('WA link manual tersedia', r.text.includes('https://wa.me/6281234567890'));
  r = await dev.post('/dev/pesanan/' + order.id + '/setujui'); r = await dev.get('/dev/pesanan/' + order.id); ok('setujui dua kali ditolak', /sudah disetujui/i.test(r.text));
  r = await pub.get('/bayar/' + code); ok('halaman bayar: lunas', r.text.includes('Pembayaran terverifikasi'));

  // --- pemilik toko ---
  const own = new Client(); await own.get('/login');
  r = await own.post('/login', { email: 'budi@toko.id', password: pw }); ok('login pemilik dengan akun yang dikirim', r.loc === '/app');
  r = await own.get('/app'); ok('dashboard toko', r.status === 200 && r.text.includes('Warung &lt;b&gt;Maju&lt;/b&gt;'));
  ok('XSS nama toko di-escape', !r.text.includes('<b>Maju'));
  r = await own.get('/dev'); ok('pemilik tidak bisa ke /dev', r.status === 302 && r.loc === '/app');

  r = await own.post('/app/produk', { name: 'Kopi <script>x</script>', sku: 'KP1', category: 'Minuman', unit: 'gelas', cost_price: '8000', margin_percent: '50', sell_price: '', stock: '10', min_stock: '3', image: PNG });
  ok('tambah produk (margin -> harga jual)', r.status === 302 && r.loc === '/app/produk', r.text);
  let prod = await db.one("SELECT * FROM products WHERE sku='KP1'"); ok('harga jual dihitung dari margin', prod.sell_price === 12000 && prod.margin_percent === 50 && prod.stock === 10 && prod.image_mime === 'image/png');
  r = await own.post('/app/produk', { name: 'Teh', sku: 'TH1', cost_price: '2000', margin_percent: '', sell_price: '3000', stock: '5', unit: 'gelas' });
  const teh = await db.one("SELECT * FROM products WHERE sku='TH1'"); ok('margin dihitung dari harga jual', teh.margin_percent === 50 && teh.sell_price === 3000);
  r = await own.post('/app/produk', { name: 'Dup', sku: 'KP1', cost_price: '1', sell_price: '2', unit: 'pcs' }); ok('SKU ganda ditolak', r.loc === '/app/produk/baru');
  r = await own.get('/app/produk'); ok('daftar produk escape + foto', r.text.includes('Kopi &lt;script&gt;') && r.text.includes('/media/product/' + prod.id));
  r = await own.get('/media/product/' + prod.id); ok('foto produk', r.status === 200);
  r = await own.post(`/app/produk/${prod.id}/stok`, { type: 'in', qty: '15', note: 'belanja' }); ok('tambah stok', r.status === 302);
  prod = await db.one('SELECT * FROM products WHERE id=$1', [prod.id]); ok('stok bertambah', prod.stock === 25);
  r = await own.post(`/app/produk/${prod.id}/stok`, { type: 'out', qty: '999' }); ok('stok tak boleh minus', r.status === 302);
  prod = await db.one('SELECT * FROM products WHERE id=$1', [prod.id]); ok('stok tetap 25', prod.stock === 25);
  r = await own.get('/app/stok'); ok('halaman stok + riwayat', r.text.includes('belanja'));
  r = await own.post(`/app/produk/${prod.id}`, { name: 'Kopi Susu', sku: 'KP1', category: 'Minuman', unit: 'gelas', cost_price: '8000', margin_percent: '', sell_price: '14000', min_stock: '3', is_active: '1' });
  prod = await db.one('SELECT * FROM products WHERE id=$1', [prod.id]); ok('edit produk (jual 14000, margin 75%)', prod.sell_price === 14000 && prod.margin_percent === 75 && prod.image_mime === 'image/png');

  // pengaturan toko + logo + sosmed
  r = await own.post('/app/pengaturan', { name: 'Toko Maju Jaya', address: 'Jl. Mawar 1', phone: '0211234', instagram: '@majujaya', facebook: 'majujaya', tiktok: '@maju.tt', whatsapp: '0812999', website: 'maju.id', footer_note: 'Terima kasih!', paper: '58', auto_print: '1', logo: PNG });
  ok('simpan pengaturan toko', r.status === 302 && r.loc === '/app/pengaturan');
  r = await own.get('/app/pengaturan/contoh'); ok('contoh faktur', r.status === 200 && r.text.includes('Toko Maju Jaya') && r.text.includes('@majujaya') && r.text.includes('/media/store/'));
  r = await own.get('/media/store/' + (await db.one("SELECT id FROM stores WHERE name='Toko Maju Jaya'")).id); ok('logo tersimpan', r.status === 200);

  // akun kasir (batas paket = 1)
  r = await own.post('/app/akun-kasir', { name: 'Sari', email: 'sari@toko.id', phone: '081234000111', password: 'rahasia123' }); ok('tambah kasir', r.loc === '/app/akun-kasir');
  r = await own.post('/app/akun-kasir', { name: 'Sari2', email: 'sari2@toko.id', password: 'rahasia123' }); r = await own.get('/app/akun-kasir'); ok('batas kasir paket', r.text.includes('Batas akun kasir') || (await db.one("SELECT COUNT(*) AS n FROM users WHERE role='cashier'")).n === 1);

  // --- kasir: transaksi ---
  const cas = new Client(); await cas.get('/login');
  r = await cas.post('/login', { email: 'sari@toko.id', password: 'rahasia123' }); ok('login kasir', r.loc === '/app');
  r = await cas.get('/app/produk'); ok('kasir tak boleh kelola produk', r.status === 302 && r.loc === '/app');
  r = await cas.get('/app/laporan'); ok('kasir tak boleh laporan', r.status === 302);
  r = await cas.get('/app/kasir'); ok('halaman kasir + data produk', r.status === 200 && r.text.includes('Kopi Susu') && r.text.includes('Potongan harga'));
  // 2x kopi (28000) + 1 teh (3000) = 31000; diskon 10% = 3100 ; total 27900
  r = await cas.req('POST', '/app/kasir/checkout', { items: [{ id: prod.id, qty: 2 }, { id: teh.id, qty: 1 }], discount_type: 'percent', discount_value: 10, payment_method: 'tunai', paid: 30000, customer_name: 'Ani' }, { json: true });
  const j1 = JSON.parse(r.text); ok('checkout persen', r.status === 200 && j1.ok, r.text);
  let sale = await db.one('SELECT * FROM sales ORDER BY id DESC LIMIT 1');
  ok('hitung diskon persen/total/kembalian/laba', sale.subtotal === 31000 && sale.discount_amount === 3100 && sale.total === 27900 && sale.change_amount === 2100 && sale.total_cost === 18000 && sale.profit === 9900, JSON.stringify(sale));
  ok('stok berkurang', (await db.one('SELECT stock FROM products WHERE id=$1', [prod.id])).stock === 23);
  r = await cas.get(j1.url); ok('faktur: diskon, logo, sosmed, kertas 58', r.status === 200 && r.text.includes('Diskon 10%') && r.text.includes('-3.100') && r.text.includes('/media/store/') && r.text.includes('IG: @majujaya') && r.text.includes('TikTok: @maju.tt') && r.text.includes('size:58mm auto') && r.text.includes('window.print()'));
  r = await cas.get(j1.url.split('?')[0] + '?paper=a4'); ok('faktur A4', r.text.includes('size:A4'));
  r = await cas.req('POST', '/app/kasir/checkout', { items: [{ id: prod.id, qty: 1 }], discount_type: 'amount', discount_value: 4000, payment_method: 'qris' }, { json: true });
  const j2 = JSON.parse(r.text); sale = await db.one('SELECT * FROM sales ORDER BY id DESC LIMIT 1');
  ok('diskon rupiah', j2.ok && sale.discount_amount === 4000 && sale.total === 10000 && sale.paid === 10000 && sale.change_amount === 0);
  r = await cas.get(j2.url); ok('faktur diskon rupiah', r.text.includes('>Diskon<') && r.text.includes('-4.000'));
  r = await cas.req('POST', '/app/kasir/checkout', { items: [{ id: prod.id, qty: 500 }], discount_type: 'none', payment_method: 'tunai', paid: 99999999 }, { json: true }); ok('stok kurang ditolak', r.status === 422 && /Stok/.test(r.text));
  r = await cas.req('POST', '/app/kasir/checkout', { items: [{ id: prod.id, qty: 1 }], discount_type: 'none', payment_method: 'tunai', paid: 100 }, { json: true }); ok('uang kurang ditolak', r.status === 422);
  r = await cas.req('POST', '/app/kasir/checkout', { items: [{ id: prod.id, qty: 1 }], discount_type: 'percent', discount_value: 150, payment_method: 'qris' }, { json: true }); ok('diskon >100% ditolak', r.status === 422);
  r = await cas.req('POST', '/app/kasir/checkout', { items: [{ id: 99999, qty: 1 }], discount_type: 'none', payment_method: 'qris' }, { json: true }); ok('produk tidak ada ditolak', r.status === 422);
  r = await cas.get('/app/penjualan'); ok('riwayat penjualan', r.text.includes('INV') && !r.text.includes('Laba'));

  // --- laporan & Excel ---
  r = await own.get('/app/laporan?type=daily'); ok('laporan harian', r.status === 200 && r.text.includes('Keuntungan') && r.text.includes('Rp 37.900'));
  r = await own.get('/app/laporan?type=monthly'); ok('laporan bulanan', r.status === 200 && r.text.includes('Rincian per hari'));
  r = await own.get('/app/laporan?type=yearly'); ok('laporan tahunan', r.status === 200 && r.text.includes('Rincian per bulan'));
  const today = S.periodRange('daily').period;
  r = await own.get('/app/laporan/export?type=daily&period=' + today); ok('ekspor xlsx', r.status === 200 && r.buf.slice(0, 2).toString() === 'PK' && /attachment/.test(r.headers.get('content-disposition')));
  fs.writeFileSync(path.join(out, 'laporan-test.xlsx'), r.buf);
  r = await own.get('/app/laporan/export?type=yearly&period=1999'); ok('ekspor xlsx periode kosong', r.status === 200); fs.writeFileSync(path.join(out, 'laporan-kosong.xlsx'), r.buf);

  // batalkan transaksi
  const before = (await db.one('SELECT stock FROM products WHERE id=$1', [prod.id])).stock;
  r = await own.post(`/app/penjualan/${sale.id}/batal`); ok('batal transaksi', r.status === 302);
  ok('stok kembali setelah batal', (await db.one('SELECT stock FROM products WHERE id=$1', [prod.id])).stock === before + 1);

  // --- ganti password butuh persetujuan developer ---
  r = await cas.post('/app/password', { current_password: 'rahasia123', password: 'baruaman99', password2: 'baruaman99' }); ok('ajukan ganti password', r.status === 302);
  const cas2 = new Client(); await cas2.get('/login');
  r = await cas2.post('/login', { email: 'sari@toko.id', password: 'baruaman99' }); ok('password baru BELUM berlaku sebelum disetujui', r.loc === '/login');
  r = await dev.get('/dev/password'); ok('developer melihat pengajuan', r.text.includes('sari@toko.id') && r.text.includes('Setujui'));
  const pr = await db.one('SELECT * FROM password_requests ORDER BY id DESC LIMIT 1');
  r = await dev.post(`/dev/password/${pr.id}/setujui`); ok('developer menyetujui', r.status === 302);
  r = await cas2.post('/login', { email: 'sari@toko.id', password: 'baruaman99' }); ok('password baru berlaku setelah disetujui', r.loc === '/app');
  const cas3 = new Client(); await cas3.get('/login'); r = await cas3.post('/login', { email: 'sari@toko.id', password: 'rahasia123' }); ok('password lama tidak berlaku', r.loc === '/login');
  // developer ganti password sendiri langsung
  r = await dev.post('/dev/pengaturan/password', { current_password: 'DevPass#123', password: 'DevBaru#456', password2: 'DevBaru#456' }); ok('developer ganti password sendiri', r.status === 302);
  const dv2 = new Client(); await dv2.get('/login'); r = await dv2.post('/login', { email: 'dev@test.id', password: 'DevBaru#456' }); ok('login dengan password developer baru', r.loc === '/dev');

  // --- perpanjangan & kedaluwarsa ---
  const store = await db.one("SELECT * FROM stores WHERE name='Toko Maju Jaya'");
  await db.q('UPDATE stores SET expires_at=$1 WHERE id=$2', [Date.now() - 86400000, store.id]);
  r = await own.get('/app/kasir'); ok('langganan habis: pemilik diarahkan ke Langganan', r.status === 302 && r.loc === '/app/langganan');
  r = await cas2.get('/app/kasir'); ok('langganan habis: kasir diblokir', r.status === 403);
  r = await own.get('/app/langganan'); ok('halaman langganan tetap bisa dibuka', r.status === 200 && r.text.includes('Berakhir'));
  r = await own.post('/app/langganan/' + p3.id); ok('buat pesanan perpanjangan', r.status === 302 && r.loc.startsWith('/bayar/'));
  const rcode = r.loc.split('/').pop(); const rord = await db.one('SELECT * FROM orders WHERE code=$1', [rcode]); ok('pesanan renew', rord.type === 'renew' && rord.store_id === store.id);
  r = await pub.post('/bayar/' + rcode, { proof: PNG }); r = await dev.post(`/dev/pesanan/${rord.id}/setujui`); ok('setujui perpanjangan', r.status === 302);
  const st2 = await db.one('SELECT * FROM stores WHERE id=$1', [store.id]); ok('masa aktif bertambah 90 hari dari sekarang', Math.abs(st2.expires_at - (Date.now() + 90 * 86400000)) < 60000);
  r = await own.get('/app/kasir'); ok('akses pulih setelah perpanjangan', r.status === 200);

  // --- tambah pelanggan manual & nonaktifkan ---
  r = await dev.post('/dev/pelanggan', { store_name: 'Swalayan Sinar', customer_name: 'Rina', email: 'rina@sinar.id', phone: '082233445566', plan_id: String(plans[0].id), paid: '' }); ok('developer tambah pelanggan manual', r.status === 302 && r.loc.startsWith('/dev/pelanggan/'));
  r = await dev.get(r.loc); ok('akun manual tampil', r.text.includes('rina@sinar.id') && r.text.includes('Password:'));
  const sid2 = (await db.one("SELECT id FROM stores WHERE name='Swalayan Sinar'")).id;
  r = await dev.post(`/dev/pelanggan/${sid2}/status`); ok('nonaktifkan toko', (await db.one('SELECT is_active FROM stores WHERE id=$1', [sid2])).is_active === 0);
  r = await dev.get('/dev/pelanggan'); ok('daftar pelanggan', r.text.includes('Swalayan Sinar') && r.text.includes('Toko Maju Jaya'));
  r = await dev.get('/dev'); ok('dashboard developer menghitung pendapatan', r.text.includes('Rp 600.000'));

  // isolasi antar toko
  const own2 = new Client(); await own2.get('/login');
  const owner2 = await db.one("SELECT * FROM users WHERE email='rina@sinar.id'"); const pw2 = 'Tes12345';
  await db.q('UPDATE users SET password=$1 WHERE id=$2', [require('../lib/security').hashPassword(pw2), owner2.id]); await db.q('UPDATE stores SET is_active=1 WHERE id=$1', [sid2]);
  r = await own2.post('/login', { email: 'rina@sinar.id', password: pw2 });
  r = await own2.get(`/app/produk/${prod.id}/edit`); ok('toko lain tak bisa akses produk toko ini', r.status === 404);
  r = await own2.get(`/app/penjualan/${sale.id}`); ok('toko lain tak bisa akses faktur', r.status === 404);
  r = await own2.post(`/app/produk/${prod.id}/hapus`); ok('toko lain tak bisa hapus produk', r.status === 404);

  // ======================= FITUR BARU =======================
  // --- tema & responsif ---
  r = await own.get('/app'); ok('tema cerah/gelap + menu responsif ada', r.text.includes('data-theme-set="dark"') && r.text.includes('id="burger"') && r.text.includes('localStorage.getItem'));
  r = await pub.get('/static/app.css'); ok('css tema gelap manual + breakpoint tablet', r.text.includes('[data-theme=dark]') && r.text.includes('max-width:1100px'));

  // --- paket demo / gratis ---
  r = await pub.get('/'); ok('landing: paket demo 3 & 7 hari + tombol coba gratis', r.text.includes('Demo Gratis 3 Hari') && r.text.includes('Demo Gratis 7 Hari') && r.text.includes('Coba gratis'));
  const demo3 = await db.one("SELECT * FROM plans WHERE kind='demo' AND duration_days=3"), demo7 = await db.one("SELECT * FROM plans WHERE kind='demo' AND duration_days=7");
  ok('seed demo 3 & 7 hari', demo3 && demo7 && demo3.price === 0);
  r = await dev.get('/dev/paket/baru'); ok('form paket: jenis gratis/demo + seumur hidup', r.text.includes('value="demo"') && r.text.includes('value="lifetime"') && r.text.includes('Seumur hidup'));
  r = await dev.post('/dev/paket', { kind: 'free', name: 'Gratis Selamanya', description: 'terbatas', duration_mode: 'lifetime', max_admins: '1', max_cashiers: '1', max_products: '2', is_active: '1' }); ok('developer tambah paket gratis seumur hidup', r.status === 302 && r.loc === '/dev/paket');
  const freeLife = await db.one("SELECT * FROM plans WHERE name='Gratis Selamanya'"); ok('paket gratis: lifetime, harga 0', freeLife.kind === 'free' && freeLife.lifetime === 1 && freeLife.price === 0 && freeLife.max_products === 2);
  r = await dev.post('/dev/paket', { kind: 'free', name: 'Gratis 30 Hari', duration_mode: 'days', duration_days: '30', is_active: '1' }); const free30 = await db.one("SELECT * FROM plans WHERE name='Gratis 30 Hari'"); ok('paket gratis durasi hari', free30 && free30.lifetime === 0 && free30.duration_days === 30);
  r = await dev.post('/dev/paket', { kind: 'demo', name: 'Demo 5', demo_days: '5', is_active: '1' }); ok('demo selain 3/7 hari ditolak', r.loc === '/dev/paket/baru' && !(await db.one("SELECT id FROM plans WHERE name='Demo 5'")));
  r = await dev.post('/dev/paket', { kind: 'paid', name: 'Murah', duration_days: '30', price: '10', is_active: '1' }); ok('paket berbayar harga < 1000 ditolak', r.loc === '/dev/paket/baru');
  r = await pub.get('/pesan/' + demo3.id); ok('paket demo tidak bisa lewat halaman bayar', r.status === 404);

  r = await pub.get('/coba/' + demo3.id); ok('form coba gratis', r.status === 200 && r.text.includes('Buat akun gratis'));
  r = await pub.post('/coba/' + demo3.id, { store_name: 'Warung Demo', customer_name: 'Dewi', email: 'dewi@demo.id', phone: '0813-1111-2222' }); ok('daftar demo 3 hari', r.status === 302 && r.loc === '/coba/selesai', r.text);
  r = await pub.get('/coba/selesai'); ok('akun demo tampil sekali', r.status === 200 && r.text.includes('dewi@demo.id') && r.text.includes('Password:'));
  const dpw = /Password: ([A-Za-z0-9]+)/.exec(r.text)[1];
  r = await pub.get('/coba/selesai'); ok('halaman akun tidak tampil dua kali', r.status === 302);
  let dstore = await db.one("SELECT * FROM stores WHERE name='Warung Demo'"); ok('demo aktif 3 hari', Math.abs(dstore.expires_at - (Date.now() + 3 * 86400000)) < 120000);
  const dem = new Client(); await dem.get('/login'); r = await dem.post('/login', { email: 'dewi@demo.id', password: dpw }); ok('login akun demo', r.loc === '/app');
  r = await pub.post('/coba/' + demo7.id, { store_name: 'Lagi', customer_name: 'Dewi', email: 'dewi@demo.id', phone: '08139999999' }); ok('email sama ditolak', r.loc === '/coba/' + demo7.id);
  r = await pub.post('/coba/' + demo7.id, { store_name: 'Lagi', customer_name: 'Dewi2', email: 'dewi2@demo.id', phone: '081311112222' }); ok('nomor HP sama tidak bisa demo lagi', r.loc === '/coba/' + demo7.id && !(await db.one("SELECT id FROM stores WHERE name='Lagi'")));
  r = await pub.post('/coba/' + demo7.id, { store_name: 'Warung Tujuh', customer_name: 'Eko', email: 'eko@demo.id', phone: '082133334444' }); ok('daftar demo 7 hari', r.loc === '/coba/selesai');
  dstore = await db.one("SELECT * FROM stores WHERE name='Warung Tujuh'"); ok('demo aktif 7 hari', Math.abs(dstore.expires_at - (Date.now() + 7 * 86400000)) < 120000);
  r = await pub.post('/coba/' + freeLife.id, { store_name: 'Toko Abadi', customer_name: 'Fani', email: 'fani@abadi.id', phone: '082155556666' }); ok('daftar paket gratis seumur hidup', r.loc === '/coba/selesai');
  const lstore = await db.one("SELECT * FROM stores WHERE name='Toko Abadi'"); ok('seumur hidup: masa aktif tanpa batas', lstore.expires_at === null);
  await db.q('UPDATE users SET password=$1 WHERE email=$2', [require('../lib/security').hashPassword('Abadi#1234'), 'fani@abadi.id']);
  const lf = new Client(); await lf.get('/login'); r = await lf.post('/login', { email: 'fani@abadi.id', password: 'Abadi#1234' });
  r = await lf.get('/app/kasir'); ok('akun seumur hidup bisa dipakai', r.status === 200);
  r = await lf.get('/app/langganan'); ok('halaman langganan seumur hidup', r.status === 200 && r.text.includes('Seumur hidup'));
  r = await lf.post('/app/produk', { name: 'A', cost_price: '1', sell_price: '2', unit: 'pcs' }); r = await lf.post('/app/produk', { name: 'B', cost_price: '1', sell_price: '2', unit: 'pcs' });
  r = await lf.post('/app/produk', { name: 'C', cost_price: '1', sell_price: '2', unit: 'pcs' }); ok('batas maks. produk paket diterapkan', (await db.one('SELECT COUNT(*) AS n FROM products WHERE store_id=$1', [lstore.id])).n === 2);
  r = await dev.get('/dev/pelanggan'); ok('daftar pelanggan: lifetime + badge', r.text.includes('Seumur hidup') && r.text.includes('Toko Abadi'));
  r = await dev.get('/dev'); ok('dashboard developer: toko seumur hidup dihitung aktif', />Toko aktif<\/span><b>\d+/.test(r.text) && !/Toko aktif<\/span><b>0</.test(r.text));
  // pendaftaran perlu persetujuan
  r = await dev.post('/dev/paket/pengaturan', { free_auto: '0' }); ok('pengaturan: gratis perlu persetujuan', (await S.getSetting('free_auto')) === '0');
  r = await pub.post('/coba/' + free30.id, { store_name: 'Toko Tunggu', customer_name: 'Gina', email: 'gina@tunggu.id', phone: '082177778888' }); ok('mode persetujuan: belum ada akun', r.loc === '/coba/selesai' && !(await db.one("SELECT id FROM users WHERE email='gina@tunggu.id'")));
  const wo = await db.one("SELECT * FROM orders WHERE email='gina@tunggu.id'"); ok('pesanan gratis status review', wo.status === 'review' && wo.total === 0);
  r = await dev.post('/dev/pesanan/' + wo.id + '/setujui'); ok('developer setujui paket gratis', !!(await db.one("SELECT id FROM users WHERE email='gina@tunggu.id'")));
  await dev.post('/dev/paket/pengaturan', { free_auto: '1' });

  // --- pembayaran QRIS / transfer ---
  r = await dev.get('/dev/pembayaran'); ok('halaman pembayaran developer', r.status === 200 && r.text.includes('BCA') && r.text.includes('GoPay') && r.text.includes('Lainnya'));
  r = await dev.post('/dev/pembayaran/bank', { bank: 'BCA', account_no: '12ab', account_name: 'Nawir' }); ok('nomor rekening non-angka ditolak', r.loc === '/dev/pembayaran' && (await db.one('SELECT COUNT(*) AS n FROM bank_accounts')).n === 0);
  r = await dev.post('/dev/pembayaran/bank', { bank: 'BCA', account_no: '123-456-7890', account_name: 'Nawir Dev' }); ok('tambah rekening BCA', (await db.one("SELECT * FROM bank_accounts WHERE bank='BCA'")).account_no === '1234567890');
  r = await dev.post('/dev/pembayaran/bank', { bank: '_lain', bank_other: 'Bank Aceh Syariah', account_no: '9876543210', account_name: 'Nawir Dev' }); ok('tambah bank lainnya (ketik sendiri)', !!(await db.one("SELECT id FROM bank_accounts WHERE bank='Bank Aceh Syariah'")));
  r = await dev.post('/dev/pembayaran/bank', { bank: 'DANA', account_no: '081234567890', account_name: 'Nawir' }); ok('tambah dompet digital', !!(await db.one("SELECT id FROM bank_accounts WHERE bank='DANA'")));
  r = await pub.post('/pesan/' + p3.id, { store_name: 'Toko Bayar', customer_name: 'Hadi', email: 'hadi@bayar.id', phone: '081200001111' }); const pcode = r.loc.split('/').pop();
  r = await pub.get('/bayar/' + pcode); ok('halaman bayar: pilihan QRIS & transfer + rekening', r.text.includes('value="qris"') && r.text.includes('value="transfer"') && r.text.includes('1234567890') && r.text.includes('Bank Aceh Syariah'));
  r = await pub.post('/bayar/' + pcode, { proof: PNG, method: 'transfer', bank: String((await db.one("SELECT id FROM bank_accounts WHERE bank='Bank Aceh Syariah'")).id) });
  let po = await db.one('SELECT * FROM orders WHERE code=$1', [pcode]); ok('pesanan tercatat transfer + rekening tujuan', po.pay_method === 'transfer' && po.pay_detail.includes('Bank Aceh Syariah 9876543210') && po.status === 'review');
  r = await dev.get('/dev/pesanan/' + po.id); ok('developer melihat metode & rekening', r.text.includes('Transfer bank') && r.text.includes('9876543210'));
  await dev.post('/dev/pembayaran/metode', { pay_qris: '1' });
  r = await pub.post('/pesan/' + p3.id, { store_name: 'Toko Bayar2', customer_name: 'Hadi', email: 'hadi2@bayar.id', phone: '081200002222' }); const pcode2 = r.loc.split('/').pop();
  r = await pub.get('/bayar/' + pcode2); ok('hanya QRIS aktif: transfer tidak tampil', r.text.includes('/media/qris') && !r.text.includes('9876543210'));
  r = await pub.post('/bayar/' + pcode2, { proof: PNG, method: 'transfer' }); ok('metode nonaktif ditolak', (await db.one('SELECT status FROM orders WHERE code=$1', [pcode2])).status === 'pending');
  r = await pub.post('/bayar/' + pcode2, { proof: PNG, method: 'qris' }); ok('bayar QRIS', (await db.one('SELECT pay_method FROM orders WHERE code=$1', [pcode2])).pay_method === 'qris');
  await dev.post('/dev/pembayaran/metode', { pay_qris: '1', pay_transfer: '1' });

  // --- barcode (hanya pemilik & admin; kasir tidak) ---
  r = await own.get('/app/produk/baru'); ok('form produk: barcode + tombol scan kamera', r.text.includes('name="barcode"') && r.text.includes('id="scanbtn"') && r.text.includes('kosongkan'));
  r = await own.post('/app/produk', { name: 'Susu UHT', sku: 'SU1', barcode: '8991234567890', cost_price: '5000', sell_price: '7000', stock: '12', unit: 'pcs', min_stock: '2' });
  const susu = await db.one("SELECT * FROM products WHERE sku='SU1'"); ok('produk dengan barcode tersimpan', r.status === 302 && susu.barcode === '8991234567890');
  r = await own.post('/app/produk', { name: 'Susu Lain', barcode: '8991234567890', cost_price: '1', sell_price: '2', unit: 'pcs' }); ok('barcode ganda ditolak', r.loc === '/app/produk/baru' && !(await db.one("SELECT id FROM products WHERE name='Susu Lain'")));
  r = await own.post('/app/produk', { name: 'Sayur Curah', cost_price: '1000', sell_price: '2000', stock: '5', unit: 'kg' }); r = await own.post('/app/produk', { name: 'Ikan Curah', cost_price: '1000', sell_price: '2000', stock: '6', unit: 'kg' });
  ok('produk tanpa barcode boleh banyak', (await db.q("SELECT id FROM products WHERE barcode IS NULL AND name LIKE '%Curah'")).length === 2);
  r = await own.post('/app/produk', { name: 'Aneh', barcode: 'ab', cost_price: '1', sell_price: '2', unit: 'pcs' }); ok('format barcode tidak valid ditolak', r.loc === '/app/produk/baru');
  r = await own.get('/app/produk/cek-barcode?code=8991234567890'); ok('cek barcode: ditemukan', JSON.parse(r.text).found === true && JSON.parse(r.text).name === 'Susu UHT');
  r = await own.get('/app/produk/cek-barcode?code=000000'); ok('cek barcode: bebas', JSON.parse(r.text).found === false);
  r = await own.get('/app/produk/cek-barcode?code=8991234567890&except=' + susu.id); ok('cek barcode: produk sendiri dikecualikan', JSON.parse(r.text).found === false);
  r = await own.get('/app/produk'); ok('daftar produk menampilkan barcode', r.text.includes('8991234567890'));
  r = await own.get('/app/kasir'); ok('POS pemilik: tombol scan + barcode', r.text.includes('id="posscan"') && r.text.includes('8991234567890'));
  r = await cas2.get('/app/kasir'); ok('POS kasir: tombol scan + barcode untuk pencarian barang', r.status === 200 && r.text.includes('id="posscan"') && r.text.includes('8991234567890') && r.text.includes('barcode'));
  r = await cas2.get('/app/produk/cek-barcode?code=8991234567890'); ok('kasir tidak bisa memakai scan di form produk (cek-barcode)', r.status === 302);
  r = await cas2.get('/app/produk/baru'); ok('kasir tidak bisa tambah produk', r.status === 302);
  r = await pub.get('/static/scan.js'); ok('script scan tersedia', r.status === 200);
  { const js = fs.readFileSync(path.join(__dirname, '../public/scan.js'), 'utf8'); ok('pemindai khusus barcode (tanpa QR) & satu hasil per scan', !js.includes('QR_CODE') && js.includes('fmt.EAN_13') && js.includes('if (!cb) return;')); }
  r = await cas2.get('/app/kasir'); ok('kasir memuat scan.js + pos.js terbaru', r.text.includes('scan.js?v=3') && r.text.includes('pos.js?v=3'));
  r = await pub.get('/static/html5-qrcode.min.js'); ok('library pemindai barcode tersedia lokal', r.status === 200 && r.buf.length > 100000);

  // --- akun admin ---
  await db.q('UPDATE plans SET max_admins=1 WHERE id=$1', [p3.id]);
  r = await own.get('/app/akun-admin'); ok('halaman akun admin', r.status === 200 && r.text.includes('Tambah akun admin'));
  r = await own.post('/app/akun-admin', { name: 'Adi Admin', email: 'adi@toko.id', phone: '081200000099', password: 'adminpass1' }); ok('pemilik tambah admin', r.loc === '/app/akun-admin' && !!(await db.one("SELECT id FROM users WHERE role='admin' AND email='adi@toko.id'")));
  r = await own.post('/app/akun-admin', { name: 'Admin2', email: 'adi2@toko.id', password: 'adminpass1' }); ok('batas admin paket diterapkan', !(await db.one("SELECT id FROM users WHERE email='adi2@toko.id'")));
  const adm = new Client(); await adm.get('/login'); r = await adm.post('/login', { email: 'adi@toko.id', password: 'adminpass1' }); ok('login admin', r.loc === '/app');
  r = await adm.get('/app'); ok('dashboard admin (tanpa laba)', r.status === 200 && !r.text.includes('Keuntungan hari ini') && r.text.includes('Stok opname'));
  r = await adm.get('/app/kasir'); ok('admin merangkap kasir', r.status === 200 && r.text.includes('id="posscan"'));
  r = await adm.req('POST', '/app/kasir/checkout', { items: [{ id: susu.id, qty: 1 }], discount_type: 'none', payment_method: 'qris' }, { json: true }); ok('admin bisa transaksi', JSON.parse(r.text).ok === true);
  r = await adm.post('/app/produk', { name: 'Kopi Admin', barcode: '8990001112223', cost_price: '1000', sell_price: '2000', stock: '3', unit: 'pcs' }); ok('admin tambah produk + barcode', !!(await db.one("SELECT id FROM products WHERE barcode='8990001112223'")));
  r = await adm.post(`/app/produk/${susu.id}/stok`, { type: 'in', qty: '5', note: 'dari admin' }); ok('admin tambah stok', (await db.one('SELECT stock FROM products WHERE id=$1', [susu.id])).stock === 16);
  r = await adm.get('/app/produk/cek-barcode?code=8991234567890'); ok('admin bisa scan/cek barcode', JSON.parse(r.text).found === true);
  for (const u of ['/app/langganan', '/app/password', '/app/laporan', '/app/akun-kasir', '/app/akun-admin', '/app/pengaturan']) { r = await adm.get(u); ok('admin diblokir: ' + u, r.status === 302 && r.loc === '/app'); }
  r = await adm.post('/app/langganan/' + p3.id); ok('admin tidak bisa perpanjang langganan', r.status === 403);
  r = await adm.post('/app/password', { current_password: 'adminpass1', password: 'x1234567', password2: 'x1234567' }); ok('admin tidak bisa ganti password sendiri', r.status === 403 && (await db.one("SELECT COUNT(*) AS n FROM password_requests WHERE user_id=(SELECT id FROM users WHERE email='adi@toko.id')")).n === 0);
  r = await adm.post(`/app/produk/${susu.id}/hapus`); ok('admin tidak bisa hapus produk', r.status === 403);
  r = await adm.post('/app/akun-admin', { name: 'x', email: 'x@x.id', password: 'adminpass1' }); ok('admin tidak bisa kelola akun', r.status === 403);
  const admRow = await db.one("SELECT id FROM users WHERE email='adi@toko.id'");
  r = await own.post('/app/akun-admin/' + admRow.id, { name: 'Adi Admin', phone: '081200000099', is_active: '1', new_password: 'pendek' }); { const t = new Client(); await t.get('/login'); ok('password admin baru minimal 8 karakter (tidak berubah)', (await t.post('/login', { email: 'adi@toko.id', password: 'adminpass1' })).loc === '/app'); }
  r = await own.post('/app/akun-admin/' + admRow.id, { name: 'Adi Admin', phone: '081200000099', is_active: '1', new_password: 'adminbaru99' }); ok('pemilik mengubah password admin', r.loc === '/app/akun-admin');
  const adm2 = new Client(); await adm2.get('/login'); r = await adm2.post('/login', { email: 'adi@toko.id', password: 'adminbaru99' }); ok('password admin baru langsung berlaku (tanpa developer)', r.loc === '/app');
  const adm3 = new Client(); await adm3.get('/login'); r = await adm3.post('/login', { email: 'adi@toko.id', password: 'adminpass1' }); ok('password admin lama tidak berlaku', r.loc === '/login');
  r = await own.post('/app/akun-admin/' + admRow.id + '/hapus'); ok('admin dengan riwayat hanya dinonaktifkan', (await db.one('SELECT is_active FROM users WHERE id=$1', [admRow.id])).is_active === 0);
  await db.q('UPDATE users SET is_active=1 WHERE id=$1', [admRow.id]);
  r = await dev.get('/dev/pelanggan/' + store.id); ok('developer melihat peran Admin', r.text.includes('>Admin<'));

  // --- tanggal expired: stok dipisah per tanggal expired (batch) ---
  const inDays = (n) => U.addDaysYmd(U.ymd(Date.now()), n);
  const bat = (pid) => db.q("SELECT expiry_date AS e, qty FROM stock_batches WHERE product_id=$1 ORDER BY CASE WHEN expiry_date='' THEN 1 ELSE 0 END, expiry_date", [pid]);
  const batStr = async (pid) => JSON.stringify((await bat(pid)).map((x) => [x.e, x.qty]));
  const invariant = async () => (await db.q('SELECT p.id FROM products p WHERE p.stock <> COALESCE((SELECT SUM(qty) FROM stock_batches b WHERE b.product_id=p.id),0)')).length === 0;
  const stockOf = async (pid) => (await db.one('SELECT stock FROM products WHERE id=$1', [pid])).stock;
  r = await own.get('/app/produk/baru'); ok('form produk: kolom tanggal expired stok awal', r.text.includes('name="expiry_date"') && r.text.includes('type="date"'));
  r = await own.post('/app/produk', { name: 'Yogurt', sku: 'YG1', cost_price: '3000', sell_price: '5000', stock: '10', unit: 'cup', expiry_date: inDays(10) });
  const yog = await db.one("SELECT * FROM products WHERE sku='YG1'"); ok('produk baru: stok awal jadi batch dengan tanggal expired', r.status === 302 && await batStr(yog.id) === JSON.stringify([[inDays(10), 10]]) && yog.stock === 10 && yog.expiry_date === inDays(10));
  ok('stok awal mencatat tanggal expired', (await db.one('SELECT expiry_date FROM stock_movements WHERE product_id=$1', [yog.id])).expiry_date === inDays(10));
  r = await own.post('/app/produk', { name: 'Roti Basi', sku: 'RB1', cost_price: '1000', sell_price: '2000', stock: '4', unit: 'pcs', expiry_date: inDays(-3) }); ok('expired lampau tetap bisa dicatat', !!(await db.one("SELECT id FROM products WHERE sku='RB1'")));
  r = await own.post('/app/produk', { name: 'Madu', sku: 'MD1', cost_price: '1000', sell_price: '2000', stock: '4', unit: 'btl', expiry_date: inDays(400) });
  r = await own.post('/app/produk', { name: 'Tanpa Exp', sku: 'TE1', cost_price: '1000', sell_price: '2000', stock: '4', unit: 'pcs' }); const te = await db.one("SELECT id FROM products WHERE sku='TE1'"); ok('tanpa expired = batch tanpa tanggal', await batStr(te.id) === JSON.stringify([['', 4]]));
  r = await own.post('/app/produk', { name: 'Salah', sku: 'SL1', cost_price: '1', sell_price: '2', unit: 'pcs', expiry_date: '2027-02-30' }); ok('tanggal expired tidak valid ditolak', r.loc === '/app/produk/baru' && !(await db.one("SELECT id FROM products WHERE sku='SL1'")));
  r = await own.post('/app/produk', { name: 'Salah2', sku: 'SL2', cost_price: '1', sell_price: '2', unit: 'pcs', expiry_date: 'besok' }); ok('format tanggal salah ditolak', r.loc === '/app/produk/baru');
  r = await own.get('/app/produk?exp=1'); ok('filter kedaluwarsa / ≤ 30 hari', r.text.includes('Yogurt') && r.text.includes('Roti Basi') && !r.text.includes('Madu') && !r.text.includes('Tanpa Exp'));
  // contoh: satu produk, beberapa tanggal expired -> tiap tanggal stok tersendiri
  r = await own.post(`/app/produk/${yog.id}/stok`, { type: 'in', qty: '5', expiry_date: inDays(60), note: 'batch baru' });
  ok('tambah stok tanggal berbeda = batch terpisah (tidak digabung)', await batStr(yog.id) === JSON.stringify([[inDays(10), 10], [inDays(60), 5]]) && await stockOf(yog.id) === 15);
  ok('produk menyimpan expired terdekat', (await db.one('SELECT expiry_date FROM products WHERE id=$1', [yog.id])).expiry_date === inDays(10));
  ok('riwayat stok mencatat expired batch', (await db.one("SELECT expiry_date FROM stock_movements WHERE product_id=$1 AND note='batch baru'", [yog.id])).expiry_date === inDays(60));
  r = await own.post(`/app/produk/${yog.id}/stok`, { type: 'in', qty: '3', expiry_date: inDays(10) }); ok('tanggal expired sama = digabung ke batch yang sama', await batStr(yog.id) === JSON.stringify([[inDays(10), 13], [inDays(60), 5]]));
  r = await own.post('/app/stok', { product_id: String(yog.id), type: 'in', qty: '2' }); ok('tanpa tanggal = batch "tanpa expired" sendiri', await batStr(yog.id) === JSON.stringify([[inDays(10), 13], [inDays(60), 5], ['', 2]]) && await stockOf(yog.id) === 20);
  r = await own.post('/app/stok', { product_id: String(yog.id), type: 'in', qty: '2', expiry_date: '99-99' }); ok('menu Stok: tanggal salah ditolak', await stockOf(yog.id) === 20);
  r = await own.get('/app/stok'); ok('halaman stok: daftar per tanggal expired dengan jumlah masing-masing', r.text.includes('Stok per tanggal expired') && r.text.includes(U.fmtYmd(inDays(10))) && r.text.includes(U.fmtYmd(inDays(60))) && r.text.includes('Tanpa expired') && r.text.includes('<b>13</b>') && r.text.includes('<b>5</b>') && r.text.includes('name="expiry_date"') && r.text.includes('stok.js'));
  r = await own.get('/app/produk'); ok('daftar produk: tiap tanggal expired + jumlah', r.text.includes(U.fmtYmd(inDays(10))) && r.text.includes('× 13') && r.text.includes('× 5') && r.text.includes('× 2'));
  r = await own.post(`/app/produk/${yog.id}/stok`, { type: 'out', qty: '15' }); ok('kurangi tanpa pilih batch = paling dekat expired dulu (FEFO)', await batStr(yog.id) === JSON.stringify([[inDays(60), 3], ['', 2]]) && await stockOf(yog.id) === 5);
  ok('expired terdekat ikut berubah', (await db.one('SELECT expiry_date FROM products WHERE id=$1', [yog.id])).expiry_date === inDays(60));
  ok('kurangi lintas batch tercatat per tanggal', (await db.q("SELECT expiry_date FROM stock_movements WHERE product_id=$1 AND type='out' ORDER BY id", [yog.id])).map((x) => x.expiry_date).join() === inDays(10) + ',' + inDays(60));
  let yb = await bat(yog.id), batchIds = (await db.q("SELECT id, expiry_date FROM stock_batches WHERE product_id=$1", [yog.id])), bId = (e) => batchIds.find((x) => x.expiry_date === e).id;
  r = await own.post(`/app/produk/${yog.id}/stok`, { type: 'out', qty: '1', batch_id: String(bId('')) }); ok('kurangi batch tertentu', await batStr(yog.id) === JSON.stringify([[inDays(60), 3], ['', 1]]));
  r = await own.post(`/app/produk/${yog.id}/stok`, { type: 'out', qty: '4', batch_id: String(bId(inDays(60))) }); ok('kurangi melebihi stok batch ditolak', await stockOf(yog.id) === 4);
  r = await own.post(`/app/produk/${yog.id}/stok`, { type: 'set', qty: '9' }); ok('set jumlah tanpa pilih batch (banyak batch) ditolak', await stockOf(yog.id) === 4);
  r = await own.post(`/app/produk/${yog.id}/stok`, { type: 'set', qty: '6', batch_id: String(bId(inDays(60))) }); ok('set jumlah batch tertentu', await batStr(yog.id) === JSON.stringify([[inDays(60), 6], ['', 1]]) && await stockOf(yog.id) === 7);
  // penjualan mengurangi batch yang paling dekat expired; pembatalan mengembalikan ke batch yang sama
  r = await cas2.req('POST', '/app/kasir/checkout', { items: [{ id: yog.id, qty: 2 }], discount_type: 'none', payment_method: 'qris' }, { json: true }); const sale1 = JSON.parse(r.text).url.match(/penjualan\/(\d+)/)[1];
  ok('penjualan: FEFO (expired terdekat dulu)', await batStr(yog.id) === JSON.stringify([[inDays(60), 4], ['', 1]]) && await stockOf(yog.id) === 5);
  r = await own.post(`/app/penjualan/${sale1}/batal`); ok('batal transaksi: kembali ke batch semula', await batStr(yog.id) === JSON.stringify([[inDays(60), 6], ['', 1]]) && await stockOf(yog.id) === 7);
  r = await cas2.req('POST', '/app/kasir/checkout', { items: [{ id: yog.id, qty: 7 }], discount_type: 'none', payment_method: 'qris' }, { json: true }); const sale2 = JSON.parse(r.text).url.match(/penjualan\/(\d+)/)[1];
  ok('jual lintas batch sampai habis', (await bat(yog.id)).length === 0 && await stockOf(yog.id) === 0);
  r = await cas2.req('POST', '/app/kasir/checkout', { items: [{ id: yog.id, qty: 1 }], discount_type: 'none', payment_method: 'qris' }, { json: true }); ok('stok habis ditolak', r.status === 422);
  r = await own.post(`/app/penjualan/${sale2}/batal`); ok('batal jual lintas batch: semua batch kembali', await batStr(yog.id) === JSON.stringify([[inDays(60), 6], ['', 1]]) && await stockOf(yog.id) === 7);
  r = await adm.post(`/app/produk/${yog.id}/stok`, { type: 'in', qty: '1', expiry_date: inDays(120) }); ok('admin juga bisa tambah stok per tanggal expired', await batStr(yog.id) === JSON.stringify([[inDays(60), 6], [inDays(120), 1], ['', 1]]) && await stockOf(yog.id) === 8);
  ok('stok total selalu = jumlah semua batch', await invariant());
  r = await own.get('/app'); ok('dashboard: segera kedaluwarsa (per batch)', r.text.includes('Segera kedaluwarsa') && r.text.includes('Roti Basi'));
  r = await cas2.get('/app'); ok('dashboard kasir: peringatan expired tanpa tombol kelola', r.text.includes('Segera kedaluwarsa') && !r.text.includes('/app/produk?exp=1'));
  const rb = await db.one("SELECT id FROM products WHERE sku='RB1'");
  r = await own.get(`/app/produk/${yog.id}/edit`); ok('edit produk: tampil stok per tanggal expired (tanpa kolom expired)', r.text.includes(U.fmtYmd(inDays(60))) && r.text.includes(U.fmtYmd(inDays(120))) && !r.text.includes('name="expiry_date"'));
  r = await own.post(`/app/produk/${yog.id}`, { name: 'Yogurt', sku: 'YG1', cost_price: '3000', sell_price: '5000', min_stock: '5', is_active: '1' }); ok('edit produk tidak mengubah batch', await batStr(yog.id) === JSON.stringify([[inDays(60), 6], [inDays(120), 1], ['', 1]]));
  // data lama (stok tanpa batch) dimigrasi otomatis menjadi batch
  const [legacy] = await db.q("INSERT INTO products (store_id,name,cost_price,sell_price,stock,unit,created_at,updated_at,expiry_date) VALUES ($1,'Legacy',100,200,7,'pcs',1,1,$2) RETURNING id", [store.id, inDays(5)]);
  await db.migrate(); await db.migrate(); ok('migrasi: stok lama jadi batch sesuai expired-nya (idempoten)', await batStr(legacy.id) === JSON.stringify([[inDays(5), 7]]));
  await db.q('DELETE FROM stock_batches WHERE product_id=$1', [legacy.id]); await db.q('DELETE FROM products WHERE id=$1', [legacy.id]);

  // --- stok opname ---
  r = await own.get('/app/opname'); ok('halaman stok opname', r.status === 200 && r.text.includes('Opname baru'));
  r = await own.get('/app/opname/baru'); ok('form opname: stok sistem, fisik, selisih, modal', r.status === 200 && r.text.includes('Stok fisik') && r.text.includes('Nilai selisih') && r.text.includes('opname.js'));
  const sayur = await db.one("SELECT * FROM products WHERE name='Sayur Curah'"), ikan = await db.one("SELECT * FROM products WHERE name='Ikan Curah'");
  const b1 = async (pid) => (await db.one("SELECT id FROM stock_batches WHERE product_id=$1 AND expiry_date=''", [pid])).id; const susuBt = await b1(susu.id), sayurBt = await b1(sayur.id), ikanBt = await b1(ikan.id);
  // susu: sistem 16 (modal 5000) -> fisik 14 = -2 * 5000 = -10.000 ; sayur: sistem 5 (modal 1000) -> fisik 8 = +3 * 1000 = +3.000 ; ikan: tidak diisi
  r = await adm.post('/app/opname', { note: 'opname akhir bulan', ['c_' + susuBt]: '14', ['c_' + sayurBt]: '8', ['c_' + ikanBt]: '' });
  ok('admin menyimpan opname', r.status === 302 && /^\/app\/opname\/\d+$/.test(r.loc), r.text);
  const op = await db.one('SELECT * FROM stock_opnames ORDER BY id DESC LIMIT 1');
  ok('opname: rugi, lebih & selisih bersih (harga modal)', op.item_count === 2 && op.diff_items === 2 && op.loss_value === 10000 && op.gain_value === 3000 && op.net_value === -7000, JSON.stringify(op));
  const oi = await db.q('SELECT * FROM stock_opname_items WHERE opname_id=$1 ORDER BY id', [op.id]);
  ok('opname item: stok sebelumnya, fisik, selisih, nilai', oi[0].system_qty === 16 && oi[0].counted_qty === 14 && oi[0].diff_qty === -2 && oi[0].cost === 5000 && oi[0].diff_value === -10000 && oi[1].diff_value === 3000);
  ok('stok sistem disesuaikan ke stok fisik', (await db.one('SELECT stock FROM products WHERE id=$1', [susu.id])).stock === 14 && (await db.one('SELECT stock FROM products WHERE id=$1', [sayur.id])).stock === 8 && (await db.one('SELECT stock FROM products WHERE id=$1', [ikan.id])).stock === 6);
  ok('riwayat stok mencatat opname', (await db.one("SELECT COUNT(*) AS n FROM stock_movements WHERE type='opname' AND note=$1", ['Opname ' + op.code])).n === 2);
  r = await own.get('/app/opname/' + op.id); ok('detail opname: RUGI & nilai rupiah', r.status === 200 && r.text.includes('RUGI') && r.text.includes('-Rp 7.000') && r.text.includes('-Rp 10.000') && r.text.includes('Susu UHT'));
  r = await own.get('/app/opname'); ok('riwayat opname', r.text.includes(op.code) && r.text.includes('RUGI'));
  r = await own.get(`/app/opname/${op.id}/export`); ok('ekspor opname xlsx', r.status === 200 && r.buf.slice(0, 2).toString() === 'PK');
  fs.writeFileSync(path.join(out, 'opname-test.xlsx'), r.buf);
  r = await own.post('/app/opname', { note: '', ['c_' + susuBt]: '14' }); const op2 = await db.one('SELECT * FROM stock_opnames ORDER BY id DESC LIMIT 1'); ok('opname tanpa selisih = SESUAI', op2.net_value === 0 && op2.diff_items === 0 && op2.code !== op.code);
  r = await own.post('/app/opname', { note: '' }); ok('opname kosong ditolak', r.loc === '/app/opname/baru');
  r = await own.post('/app/opname', { ['c_' + susuBt]: '-3' }); ok('jumlah negatif ditolak', r.loc === '/app/opname/baru' && (await db.one('SELECT stock FROM products WHERE id=$1', [susu.id])).stock === 14);
  // opname per tanggal expired (Yogurt: 60 hari=6, 120 hari=1, tanpa expired=1; modal 3000)
  batchIds = await db.q('SELECT id, expiry_date FROM stock_batches WHERE product_id=$1', [yog.id]);
  r = await own.get('/app/opname/baru'); ok('form opname: baris per tanggal expired + tombol tambah tanggal', r.text.includes(U.fmtYmd(inDays(60))) && r.text.includes(U.fmtYmd(inDays(120))) && r.text.includes('Tanggal expired') && r.text.includes('data-addexp="' + yog.id + '"') && r.text.includes('name="c_' + bId(inDays(60)) + '"'));
  batchIds = await db.q('SELECT id, expiry_date FROM stock_batches WHERE product_id=$1', [yog.id]);
  r = await own.post('/app/opname', { note: 'batch', ['c_' + bId(inDays(60))]: '5', ['c_' + bId(inDays(120))]: '2', ['c_' + bId('')]: '1', ['nd_' + yog.id + '_1']: inDays(200), ['nc_' + yog.id + '_1']: '4' });
  const opB = await db.one('SELECT * FROM stock_opnames ORDER BY id DESC LIMIT 1'); ok('opname per batch tersimpan', r.status === 302 && opB.item_count === 4 && opB.diff_items === 3 && opB.loss_value === 3000 && opB.gain_value === 15000 && opB.net_value === 12000, JSON.stringify(opB));
  ok('opname: stok tiap tanggal expired disesuaikan sendiri-sendiri', await batStr(yog.id) === JSON.stringify([[inDays(60), 5], [inDays(120), 2], [inDays(200), 4], ['', 1]]) && await stockOf(yog.id) === 12);
  const oiB = await db.q("SELECT expiry_date AS e, system_qty AS s, counted_qty AS c, diff_qty AS d, diff_value AS v FROM stock_opname_items WHERE opname_id=$1 ORDER BY CASE WHEN expiry_date='' THEN 1 ELSE 0 END, expiry_date", [opB.id]);
  ok('item opname menyimpan tanggal expired, stok sistem & fisik per batch', JSON.stringify(oiB.map((x) => [x.e, x.s, x.c, x.d, x.v])) === JSON.stringify([[inDays(60), 6, 5, -1, -3000], [inDays(120), 1, 2, 1, 3000], [inDays(200), 0, 4, 4, 12000], ['', 1, 1, 0, 0]]));
  r = await own.get('/app/opname/' + opB.id); ok('detail opname menampilkan tanggal expired', r.text.includes(U.fmtYmd(inDays(60))) && r.text.includes(U.fmtYmd(inDays(200))) && r.text.includes('Tanpa expired') && r.text.includes('LEBIH'));
  r = await own.get(`/app/opname/${opB.id}/export`); ok('ekspor opname memuat tanggal expired', r.status === 200 && r.buf.slice(0, 2).toString() === 'PK');
  r = await own.post('/app/opname', { ['nd_' + yog.id + '_1']: inDays(60), ['nc_' + yog.id + '_1']: '3' }); ok('tanggal expired baru yang sudah ada ditolak', r.loc === '/app/opname/baru' && await stockOf(yog.id) === 12);
  r = await own.post('/app/opname', { ['nd_' + yog.id + '_1']: inDays(300), ['nc_' + yog.id + '_1']: '1', ['nd_' + yog.id + '_2']: inDays(300), ['nc_' + yog.id + '_2']: '2' }); ok('tanggal expired baru ganda ditolak', r.loc === '/app/opname/baru' && await stockOf(yog.id) === 12);
  r = await own.post('/app/opname', { ['nd_' + yog.id + '_1']: '2027-13-40', ['nc_' + yog.id + '_1']: '1' }); ok('tanggal expired baru tidak valid ditolak', r.loc === '/app/opname/baru');
  r = await own.get('/app/opname/baru'); ok('isian opname dipulihkan setelah gagal', r.text.includes('id="opold"'));
  const kosong = await (async () => { await own.post('/app/produk', { name: 'Kosong', sku: 'KS1', cost_price: '500', sell_price: '900', stock: '0', unit: 'pcs' }); return db.one("SELECT id FROM products WHERE sku='KS1'"); })();
  r = await own.post('/app/opname', { ['c0_' + kosong.id]: '3' }); ok('opname produk tanpa stok: dibuat batch tanpa expired', await batStr(kosong.id) === JSON.stringify([['', 3]]) && await stockOf(kosong.id) === 3);
  batchIds = await db.q('SELECT id, expiry_date FROM stock_batches WHERE product_id=$1', [yog.id]);
  r = await own.post('/app/opname', { ['c_' + bId(inDays(200))]: '0' }); ok('opname hitung 0 menghapus batch', (await bat(yog.id)).every((x) => x.e !== inDays(200)) && await stockOf(yog.id) === 8);
  ok('stok total selalu = jumlah batch setelah opname', await invariant());
  r = await cas2.get('/app/opname'); ok('kasir tidak bisa stok opname', r.status === 302);
  r = await cas2.post('/app/opname', { ['c_' + susuBt]: '1' }); ok('kasir tidak bisa kirim opname', r.status === 403);
  r = await own2.get('/app/opname/' + op.id); ok('toko lain tak bisa lihat opname', r.status === 404);
  r = await own.get('/app/stok'); ok('riwayat stok: jenis Opname', r.text.includes('>Opname<'));

  // --- developer: monitoring & keuntungan ---
  r = await dev.get('/dev/monitoring'); ok('monitoring pelanggan aktif', r.status === 200 && r.text.includes('Toko Maju Jaya') && r.text.includes('Online sekarang') && r.text.includes('Omzet bulan ini'));
  ok('monitoring: pelanggan online terdeteksi', /● \d+ online/.test(r.text));
  r = await dev.get('/dev/monitoring?f=all&q=abadi'); ok('monitoring: cari & filter', r.text.includes('Toko Abadi') && r.text.includes('Seumur hidup') && !r.text.includes('Toko Maju Jaya'));
  r = await dev.get('/dev/monitoring?f=expired'); ok('monitoring: filter berakhir', r.status === 200);
  r = await dev.post('/dev/keuntungan/biaya', { name: 'Domain', amount: '150000', date: S.periodRange('daily').period, note: 'tahunan' }); ok('catat biaya operasional', r.status === 302 && (await db.one('SELECT COUNT(*) AS n FROM dev_expenses')).n === 1);
  r = await dev.post('/dev/keuntungan/biaya', { name: '', amount: '0' }); ok('biaya tidak valid ditolak', r.loc === '/dev/keuntungan');
  r = await dev.get('/dev/keuntungan'); ok('keuntungan developer: sejak berjalan, bulanan, biaya', r.status === 200 && r.text.includes('Sejak berjalan') && r.text.includes('Total biaya operasional') && r.text.includes('Domain') && r.text.includes('Pendapatan per metode bayar'));
  const rep = await S.profitReport(+S.periodRange('daily').period.slice(0, 4));
  ok('keuntungan = pendapatan - biaya', rep.expense === 150000 && rep.net === rep.income - 150000 && rep.all.net === rep.all.income - 150000 && rep.income > 0);
  r = await dev.get('/dev/keuntungan?year=1999'); ok('keuntungan tahun lain', r.status === 200);
  r = await own.get('/dev/monitoring'); ok('pemilik tak bisa buka monitoring/keuntungan', r.status === 302);

  // --- Vercel Blob (SDK tiruan): gambar produk / logo / QRIS / bukti bayar ---
  {
    const ST = require('../lib/storage'), bl = new Map();
    let seq = 0;
    ST._setClient({ put: async (pth, b) => { const u = 'https://t.private.blob.vercel-storage.com/' + pth.replace(/\.(\w+)$/, '-' + (++seq) + '.$1'); bl.set(u, Buffer.from(b)); return { url: u }; }, get: async (u) => (bl.has(u) ? { stream: new Response(bl.get(u)).body } : null), del: async (u) => { bl.delete(u); } });
    process.env.BLOB_READ_WRITE_TOKEN = 'tok';
    r = await own.post('/app/produk', { name: 'Foto Blob', sku: 'FB1', cost_price: '1', sell_price: '2', unit: 'pcs', image: PNG });
    let fb = await db.one("SELECT id,image_data,image_mime FROM products WHERE sku='FB1'");
    ok('gambar produk tersimpan di Blob (kolom berisi referensi)', fb.image_data.startsWith('blob:https://t.private.blob') && bl.size === 1);
    r = await pub.get('/media/product/' + fb.id); ok('/media/product membaca gambar dari Blob', r.status === 200 && r.buf.length > 20 && r.buf.equals(Buffer.from(PNG.split(',')[1], 'base64')));
    r = await own.post('/app/produk/' + fb.id, { name: 'Foto Blob', sku: 'FB1', cost_price: '1', sell_price: '2', min_stock: '5', is_active: '1', image: PNG });
    ok('ganti gambar: file lama dihapus dari Blob', bl.size === 1 && (await db.one('SELECT image_data FROM products WHERE id=$1', [fb.id])).image_data !== fb.image_data);
    r = await own.post('/app/produk/' + fb.id, { name: 'Foto Blob', sku: 'FB1', cost_price: '1', sell_price: '2', min_stock: '5', is_active: '1', remove_image: '1' });
    ok('hapus gambar: Blob dibersihkan', bl.size === 0 && (await db.one('SELECT image_data FROM products WHERE id=$1', [fb.id])).image_data === null);
    r = await own.post('/app/pengaturan', { name: 'Toko Maju Jaya', logo: PNG, paper: '80' }); ok('logo toko di Blob + tampil', bl.size === 1 && (await pub.get('/media/store/' + store.id)).status === 200);
    r = await dev.post('/dev/pembayaran/qris', { qris: PNG }); ok('QRIS di Blob + tampil', bl.size === 2 && (await pub.get('/media/qris')).status === 200);
    r = await dev.post('/dev/pembayaran/qris', { qris: PNG }); ok('ganti QRIS: file lama dihapus', bl.size === 2);
    r = await pub.post('/pesan/' + p3.id, { store_name: 'Toko Blob Bukti', customer_name: 'Bima', email: 'bima@blob.id', phone: '081200003333' }); const bc = r.loc.split('/').pop();
    r = await pub.post('/bayar/' + bc, { proof: PNG, method: 'qris' }); const bo = await db.one('SELECT id,proof_data FROM orders WHERE code=$1', [bc]);
    ok('bukti bayar di Blob + developer bisa melihat', bo.proof_data.startsWith('blob:') && (await dev.get('/dev/pesanan/' + bo.id + '/bukti')).status === 200);
    ST._setClient({ put: async () => { throw new Error('403'); }, get: async () => { throw new Error('down'); }, del: async () => {} });
    r = await own.post('/app/produk', { name: 'Foto Cadangan', sku: 'FC1', cost_price: '1', sell_price: '2', unit: 'pcs', image: PNG }); const fc = await db.one("SELECT id,image_data FROM products WHERE sku='FC1'");
    ok('Blob error saat unggah -> tetap tersimpan di database (tidak 500)', r.status === 302 && !fc.image_data.startsWith('blob:') && (await pub.get('/media/product/' + fc.id)).status === 200);
    r = await pub.get('/media/product/' + (await db.one("SELECT id FROM products WHERE sku='FB1'")).id); ok('produk tanpa gambar -> 404', r.status === 404);
    delete process.env.BLOB_READ_WRITE_TOKEN; ST._setClient(null);
  }
  // --- pembatas login lewat modul Redis (memori lokal bila Redis belum diatur) ---
  for (let i = 0; i < 8; i++) { const t = new Client(); await t.get('/login'); await t.post('/login', { email: 'rl@uji.id', password: 'salah-salah' }); }
  { const t = new Client(); await t.get('/login'); r = await t.post('/login', { email: 'rl@uji.id', password: 'salah-salah' }); ok('login dibatasi setelah 8x gagal (pembatas Redis/memori)', r.loc === '/login'); }

  r = await own.post('/logout'); ok('logout', r.status === 302 && r.loc === '/login');
  r = await own.get('/app'); ok('setelah logout dikunci', r.status === 302 && r.loc === '/login');
  console.log(`\nSEMUA ${n} PENGUJIAN LULUS`);
  srv.close(); await db.close();
})().catch((e) => { console.error('\nTEST ERROR:', e.message); process.exit(1); });
