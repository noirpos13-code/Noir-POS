const { html, raw, esc, jsonScript } = require('../lib/html');
const U = require('../lib/util');
const { rupiah, numfmt, fmtDateTime } = U;
const { page, csrf, pager } = require('./layout');

// Tanggal expired (YYYY-MM-DD): badge status relatif terhadap hari ini
const fmtExp = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
function expInfo(d) {
  if (!d) return null;
  const today = U.ymd(Date.now()), days = Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
  if (days < 0) return { cls: 'bad', label: 'Kedaluwarsa', days };
  if (days === 0) return { cls: 'bad', label: 'Hari ini', days };
  if (days <= 30) return { cls: 'warn', label: days + ' hari lagi', days };
  return { cls: 'ok', label: fmtExp(d), days };
}
const expBadge = (d) => { const e = expInfo(d); return e ? html`<span class="badge ${e.cls}" title="Expired ${fmtExp(d)}">${e.label}</span>` : html`<span class="mut">-</span>`; };

const batchLabel = (e) => (e ? fmtExp(e) : 'Tanpa expired');
// Isian tambah / kurangi / set stok (per tanggal expired). Dipakai di daftar produk & halaman Stok.
function stockFields(batches = []) {
  return html`<div class="f"><select name="type" data-stk="type"><option value="in">Tambah stok</option><option value="out">Kurangi (rusak/hilang/expired)</option><option value="set">Set jumlah (per tanggal expired)</option></select></div>
   <div class="f"><input name="qty" type="number" min="0" step="1" placeholder="Jumlah" required></div>
   <div class="f" data-stk="in"><label style="font-size:12px">Tanggal expired stok yang masuk</label><input name="expiry_date" type="date"><div class="hint" style="font-size:11px">Tanggal berbeda = stok terpisah. Kosong = tanpa expired.</div></div>
   <div class="f" data-stk="batch" style="display:none"><label style="font-size:12px">Pilih tanggal expired (batch)</label><select name="batch_id" data-stk="batchsel" disabled><option value="">Otomatis (paling dekat expired)</option>${batches.map((b) => html`<option value="${b.id}">${batchLabel(b.expiry)} — ${b.qty}</option>`)}</select></div>`;
}

const METHODS = { tunai: 'Tunai', qris: 'QRIS', transfer: 'Transfer', debit: 'Kartu Debit' };

function dashboard(c, d) {
  const owner = c.user.role === 'owner';
  return page(c, 'Dashboard', html`
  <div class="head"><h1>Dashboard</h1><a class="btn pri" href="/app/kasir">Buka Kasir</a></div>
  <div class="grid g4">
    <div class="stat"><span>Transaksi hari ini</span><b>${d.today.count}</b></div>
    <div class="stat"><span>Penjualan hari ini</span><b>${rupiah(d.today.total)}</b></div>
    ${owner ? html`<div class="stat"><span>Keuntungan hari ini</span><b>${rupiah(d.today.profit)}</b></div>
    <div class="stat"><span>Penjualan bulan ini</span><b>${rupiah(d.month.total)}</b></div>` : ''}
  </div>
  <div class="grid g2" style="margin-top:16px">
   <div class="card"><h2>Stok menipis</h2>${d.low.length ? html`<table><tr><th>Produk</th><th class="r">Stok</th></tr>${d.low.map((p) => html`<tr><td>${p.name}</td><td class="r"><span class="badge ${p.stock <= 0 ? 'bad' : 'warn'}">${p.stock} ${p.unit}</span></td></tr>`)}</table>` : html`<p class="mut">Semua stok aman.</p>`}
    ${c.user.role !== 'cashier' ? html`<a class="btn sm" href="/app/stok">Kelola stok</a> <a class="btn sm" href="/app/opname/baru">Stok opname</a>` : ''}</div>
   ${(d.expiring || []).length ? html`<div class="card"><h2>Segera kedaluwarsa</h2><table><tr><th>Produk</th><th class="r">Stok</th><th class="r">Expired</th></tr>${d.expiring.map((p) => html`<tr><td>${p.name}</td><td class="r">${p.stock} ${p.unit}</td><td class="r">${fmtExp(p.expiry_date)} ${expBadge(p.expiry_date)}</td></tr>`)}</table>${c.user.role !== 'cashier' ? html`<a class="btn sm" href="/app/produk?exp=1">Lihat produk</a>` : ''}</div>` : ''}
   <div class="card"><h2>Transaksi terakhir</h2>${d.recent.length ? html`<table>${d.recent.map((s) => html`<tr><td><a href="/app/penjualan/${s.id}">${s.invoice_no}</a><div class="mut" style="font-size:12px">${fmtDateTime(s.created_at)}</div></td><td class="r">${rupiah(s.total)}</td></tr>`)}</table>` : html`<p class="mut">Belum ada transaksi.</p>`}</div>
  </div>
  ${owner && c.store.expires_at ? html`<p class="mut">Langganan aktif sampai ${U.fmtDate(c.store.expires_at)}.</p>` : ''}`);
}

function pos(c, products) {
  const canScan = true;                          // scan barcode saat mencari barang: pemilik, admin, dan kasir
  const canManage = c.user.role !== 'cashier';   // tambah produk hanya pemilik & admin
  const data = products.map((p) => ({ id: p.id, name: p.name, sku: p.sku || '', bc: canScan ? p.barcode || '' : '', cat: p.category || '', price: p.sell_price, stock: p.stock, unit: p.unit, img: p.image_mime ? p.updated_at : 0 }));
  return page(c, 'Kasir', html`
  <div class="pos">
   <div><div class="row" style="margin-bottom:10px;flex-wrap:nowrap"><input id="q" placeholder="${canScan ? 'Cari nama / SKU / barcode…' : 'Cari nama / SKU produk…'}" autofocus autocomplete="off">${canScan ? html`<button type="button" class="btn" id="posscan" style="flex:0 0 auto;min-width:0" title="Scan barcode dengan kamera">📷 Scan</button>` : ''}</div>
    <div class="tabs" id="cats"></div><div class="pgrid" id="pgrid"></div>
    ${products.length ? '' : html`<div class="alert info">Belum ada produk. ${canManage ? html`<a href="/app/produk/baru">Tambah produk dulu</a>.` : 'Minta pemilik menambah produk.'}</div>`}</div>
   <div class="card cart"><h2>Keranjang</h2><div class="cartl" id="cart"></div>
    <div class="sum"><span>Subtotal</span><b id="subtotal">Rp 0</b></div>
    <div class="row" style="margin:8px 0"><div><label>Diskon</label><select id="dtype"><option value="none">Tanpa diskon</option><option value="percent">Persen (%)</option><option value="amount">Potongan harga (Rp)</option></select></div>
     <div><label>Nilai diskon</label><input id="dval" type="number" min="0" step="any" value="0" disabled></div></div>
    <div class="sum"><span>Diskon</span><b id="discount">- Rp 0</b></div>
    <div class="sum big"><span>Total</span><b id="total">Rp 0</b></div>
    <div class="row" style="margin-top:8px"><div><label>Pembayaran</label><select id="pm"><option value="tunai">Tunai</option><option value="qris">QRIS</option><option value="transfer">Transfer</option><option value="debit">Kartu Debit</option></select></div>
     <div id="paidbox"><label>Uang diterima</label><input id="paid" type="number" min="0" step="any" inputmode="numeric"></div></div>
    <div class="row" style="margin:6px 0"><button type="button" class="btn sm" id="exact">Uang pas</button><div class="sum" style="flex:2"><span>Kembalian</span><b id="change">Rp 0</b></div></div>
    <div class="f"><label>Nama pelanggan (opsional)</label><input id="cust" maxlength="100"></div>
    <div id="err" class="alert error" style="display:none"></div>
    <button class="btn pri lg" id="pay" disabled>Bayar &amp; Cetak Faktur</button><button type="button" class="btn lg" id="clear" style="margin-top:8px">Kosongkan</button></div>
  </div>
  <script type="application/json" id="pdata">${jsonScript({ products: data, url: '/app/kasir/checkout', scan: canScan })}</script>`,
  { scripts: raw('<script src="/static/scan.js?v=3"></script><script src="/static/pos.js?v=3"></script>') });
}

function productList(c, rows, total, pageNo, per, q, low, exp, bm = {}) {
  return page(c, 'Produk', html`
  <div class="head"><h1>Produk</h1><a class="btn pri" href="/app/produk/baru">+ Tambah produk</a></div>
  <form class="card row" method="get"><div><input name="q" placeholder="Cari nama / SKU / barcode / kategori" value="${q}"></div>
   <div style="flex:0 0 auto"><label style="display:flex;gap:6px;align-items:center;margin:8px 0"><input type="checkbox" name="low" value="1" ${low ? 'checked' : ''}> Stok menipis saja</label></div>
   <div style="flex:0 0 auto"><label style="display:flex;gap:6px;align-items:center;margin:8px 0"><input type="checkbox" name="exp" value="1" ${exp ? 'checked' : ''}> Kedaluwarsa / ≤ 30 hari</label></div>
   <div style="flex:0 0 auto"><button class="btn">Cari</button></div></form>
  <div class="card scroll"><table><tr><th></th><th>Produk</th><th class="r">Modal</th><th class="r">Margin</th><th class="r">Harga jual</th><th class="r">Stok</th><th>Stok per tanggal expired</th><th></th></tr>
   ${rows.map((p) => html`<tr>
    <td>${p.image_mime ? html`<img class="thumb" loading="lazy" src="/media/product/${p.id}?v=${p.updated_at}" alt="">` : html`<div class="thumb"></div>`}</td>
    <td><b>${p.name}</b> ${p.is_active ? '' : html`<span class="badge bad">nonaktif</span>`}<div class="mut" style="font-size:12px">${p.sku ? 'SKU ' + p.sku + ' · ' : ''}${p.barcode ? '▮▯ ' + p.barcode + ' · ' : ''}${p.category || ''}</div></td>
    <td class="r">${rupiah(p.cost_price)}</td><td class="r">${(Math.round(p.margin_percent * 100) / 100).toString().replace('.', ',')}%</td><td class="r"><b>${rupiah(p.sell_price)}</b></td>
    <td class="r"><span class="badge ${p.stock <= 0 ? 'bad' : p.stock <= p.min_stock ? 'warn' : 'ok'}">${p.stock} ${p.unit}</span></td>
    <td>${(bm[p.id] || []).length ? (bm[p.id] || []).map((b) => html`<div style="white-space:nowrap;margin-bottom:3px">${b.expiry ? html`${fmtExp(b.expiry)} ${expBadge(b.expiry)}` : html`<span class="mut">Tanpa expired</span>`} <b>× ${b.qty} ${p.unit}</b></div>`) : html`<span class="mut">-</span>`}</td>
    <td class="r" style="white-space:nowrap"><details style="display:inline-block;text-align:left"><summary class="btn sm">Stok</summary>
      <form method="post" action="/app/produk/${p.id}/stok" data-stkform style="position:absolute;z-index:5;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;width:250px;box-shadow:0 8px 24px rgba(0,0,0,.18)">${csrf(c)}
      ${stockFields(bm[p.id] || [])}<button class="btn pri sm">Simpan</button></form></details>
     <a class="btn sm" href="/app/produk/${p.id}/edit">Edit</a>
     ${c.user.role === 'owner' ? html`<form method="post" action="/app/produk/${p.id}/hapus" style="display:inline" data-confirm="Hapus produk ${p.name}? Jika sudah pernah terjual, produk hanya dinonaktifkan.">${csrf(c)}<button class="btn sm bad">Hapus</button></form>` : ''}</td></tr>`)}
   ${rows.length ? '' : html`<tr><td colspan="8" class="mut">Belum ada produk.</td></tr>`}</table>${pager(c, total, per, pageNo)}</div>`, { scripts: raw('<script src="/static/stok.js?v=1"></script>') });
}

function productForm(c, p, old = {}, batches = []) {
  const v = (k, d = '') => (old[k] !== undefined ? old[k] : p && p[k] !== null && p[k] !== undefined ? p[k] : d);
  const edit = !!p;
  return page(c, edit ? 'Edit produk' : 'Produk baru', html`
  <div class="head"><h1>${edit ? 'Edit produk' : 'Produk baru'}</h1><a class="btn" href="/app/produk">← Kembali</a></div>
  <form class="card" method="post" action="${edit ? '/app/produk/' + p.id : '/app/produk'}">${csrf(c)}<input type="hidden" name="image" id="image">
   <div class="row"><div class="f" style="flex:2"><label>Nama produk *</label><input name="name" required maxlength="150" value="${v('name')}"></div>
    <div class="f"><label>SKU / kode (opsional)</label><input name="sku" maxlength="50" value="${v('sku')}"></div></div>
   <div class="f"><label>Barcode produk (opsional)</label>
    <div class="inline-in"><input id="barcode" name="barcode" maxlength="64" inputmode="text" autocomplete="off" placeholder="Scan atau ketik nomor barcode" value="${v('barcode')}" data-except="${edit ? p.id : 0}">
     <button type="button" class="btn" id="scanbtn" style="flex:0 0 auto">📷 Scan</button></div>
    <div id="bcmsg" class="hint">Boleh scan dengan kamera HP/tablet, ketik nomor manual, atau <b>kosongkan</b> bila produk tidak punya barcode.</div></div>
   <div class="row"><div class="f"><label>Kategori</label><input name="category" maxlength="60" value="${v('category')}"></div>
    <div class="f"><label>Satuan</label><input name="unit" maxlength="20" value="${v('unit', 'pcs')}" required></div></div>
   <div class="card" style="background:var(--bg)"><h3>Harga &amp; margin keuntungan</h3>
    <div class="row"><div class="f"><label>Harga modal (Rp) *</label><input id="cost" name="cost_price" type="number" min="0" step="1" required value="${v('cost_price', 0)}"></div>
     <div class="f"><label>Margin keuntungan (% dari modal)</label><input id="margin" name="margin_percent" type="number" min="0" step="any" value="${v('margin_percent', 0)}"></div>
     <div class="f"><label>Harga jual (Rp) *</label><input id="sell" name="sell_price" type="number" min="0" step="1" required value="${v('sell_price', 0)}"></div></div>
    <p class="hint">Isi modal + margin, harga jual terhitung otomatis. Atau isi harga jual, margin terhitung otomatis. Laba per unit: <b id="unitprofit">Rp 0</b></p></div>
   <div class="row">${edit ? '' : html`<div class="f"><label>Stok awal</label><input name="stock" type="number" min="0" step="1" value="${v('stock', 0)}"></div>`}
    <div class="f"><label>Batas stok menipis</label><input name="min_stock" type="number" min="0" step="1" value="${v('min_stock', 5)}"></div></div>
   ${edit ? html`<div class="f"><label>Stok per tanggal expired</label>${batches.length ? html`<table>${batches.map((b) => html`<tr><td>${b.expiry ? html`${fmtExp(b.expiry)} ${expBadge(b.expiry)}` : 'Tanpa expired'}</td><td class="r"><b>${b.qty} ${p.unit}</b></td></tr>`)}</table>` : html`<div class="mut">Belum ada stok.</div>`}<div class="hint">Tambah / kurangi / atur stok per tanggal expired lewat menu <a href="/app/stok">Stok</a> atau tombol Stok di daftar produk.</div></div>`
    : html`<div class="f"><label>Tanggal expired stok awal (opsional)</label><input name="expiry_date" type="date" value="${v('expiry_date')}"><div class="hint">Berlaku untuk jumlah stok awal di atas. Stok yang masuk dengan tanggal expired lain ditambahkan terpisah lewat menu Stok.</div></div>`}
   ${edit ? html`<div class="f"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="is_active" value="1" ${(old.name !== undefined ? old.is_active : p.is_active) ? 'checked' : ''}> Produk aktif (tampil di kasir)</label></div>` : ''}
   <div class="f"><label>Foto produk</label>${edit && p.image_mime ? html`<img class="thumb" style="width:90px;height:90px;margin-bottom:8px" src="/media/product/${p.id}?v=${p.updated_at}" alt="">` : ''}
    <input type="file" accept="image/*" data-img data-target="#image" data-preview="#pv" data-max="600" data-remove="#rmimg"><img id="pv" style="display:none;width:90px;height:90px;object-fit:cover;border-radius:8px;margin-top:8px" alt="">
    ${edit && p.image_mime ? html`<label style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" id="rmimg" name="remove_image" value="1"> Hapus foto</label>` : ''}
    <div class="hint">Foto otomatis diperkecil di browser sebelum diunggah.</div></div>
   <button class="btn pri">Simpan produk</button></form>`,
  { scripts: raw('<script src="/static/scan.js?v=3"></script><script src="/static/product.js?v=2"></script>') });
}

const MT = { opname: ['warn', 'Opname'], in: ['ok', 'Masuk'], out: ['bad', 'Keluar'], adjust: ['warn', 'Koreksi'], sale: ['', 'Penjualan'], void: ['ok', 'Batal jual'] };
function stockPage(c, d) {
  const { products, low, moves, total, pageNo, per, expiring, batches, btotal, bpg, bper, allBatches } = d;
  const map = {};
  for (const b of allBatches) (map[b.product_id] = map[b.product_id] || []).push({ id: b.id, label: batchLabel(b.expiry_date), qty: b.qty });
  const first = products[0], firstB = first ? allBatches.filter((b) => b.product_id === first.id).map((b) => ({ id: b.id, expiry: b.expiry_date, qty: b.qty })) : [];
  let prev = null;
  return page(c, 'Stok', html`
  <div class="head"><h1>Stok</h1></div>
  <p class="mut">Stok dicatat <b>per tanggal expired</b>: barang masuk dengan tanggal expired berbeda tidak digabung, masing-masing punya jumlah sendiri. Saat dijual, kasir otomatis mengurangi yang paling dekat expired lebih dulu.</p>
  <div class="grid g2"><form class="card" method="post" action="/app/stok" data-stkform>${csrf(c)}<h2>Tambah / koreksi stok</h2>
    <div class="f"><label>Produk</label><select name="product_id" required>${products.map((p) => html`<option value="${p.id}">${p.name} (total ${p.stock})</option>`)}</select></div>
    ${stockFields(firstB)}
    <div class="f"><label>Catatan</label><input name="note" maxlength="150" placeholder="mis. belanja dari supplier"></div><button class="btn pri">Simpan</button></form>
   <div class="card"><h2>Stok menipis</h2>${low.length ? html`<table>${low.map((p) => html`<tr><td>${p.name}</td><td class="r"><span class="badge ${p.stock <= 0 ? 'bad' : 'warn'}">${p.stock} ${p.unit}</span></td></tr>`)}</table>` : html`<p class="mut">Semua stok aman.</p>`}
    <h2 style="margin-top:14px">Segera kedaluwarsa</h2>${expiring.length ? html`<table>${expiring.map((p) => html`<tr><td>${p.name}</td><td class="r">${p.stock} ${p.unit}</td><td class="r">${fmtExp(p.expiry_date)} ${expBadge(p.expiry_date)}</td></tr>`)}</table>` : html`<p class="mut">Tidak ada stok yang kedaluwarsa dalam 30 hari.</p>`}</div></div>
  <div class="card scroll"><h2>Stok per tanggal expired</h2><table><tr><th>Produk</th><th>Tanggal expired</th><th class="r">Stok tanggal ini</th><th>Status</th><th class="r">Total stok produk</th></tr>
   ${batches.map((b) => { const same = prev === b.product_id; prev = b.product_id; return html`<tr><td>${same ? html`<span class="mut">↳</span>` : html`<b>${b.name}</b>`}</td><td>${b.expiry_date ? fmtExp(b.expiry_date) : html`<span class="mut">Tanpa expired</span>`}</td><td class="r"><b>${b.qty}</b> ${b.unit}</td><td>${b.expiry_date ? expBadge(b.expiry_date) : ''}</td><td class="r">${same ? '' : b.stock + ' ' + b.unit}</td></tr>`; })}
   ${batches.length ? '' : html`<tr><td colspan="5" class="mut">Belum ada stok.</td></tr>`}</table>${pager(c, btotal, bper, bpg, 'bp')}</div>
  <div class="card scroll"><h2>Riwayat stok</h2><table><tr><th>Waktu</th><th>Produk</th><th>Jenis</th><th class="r">Jumlah</th><th class="r">Saldo total</th><th>Expired</th><th>Catatan</th><th>Oleh</th></tr>
   ${moves.map((m) => html`<tr><td>${fmtDateTime(m.created_at)}</td><td>${m.product_name}</td><td><span class="badge ${(MT[m.type] || [''])[0]}">${(MT[m.type] || ['', m.type])[1]}</span></td><td class="r">${m.qty > 0 ? '+' : ''}${m.qty}</td><td class="r">${m.balance ?? ''}</td><td>${m.expiry_date ? fmtExp(m.expiry_date) : ''}</td><td>${m.note || ''}</td><td>${m.user_name || ''}</td></tr>`)}
   ${moves.length ? '' : html`<tr><td colspan="8" class="mut">Belum ada riwayat.</td></tr>`}</table>${pager(c, total, per, pageNo)}</div>
  <script type="application/json" id="stkdata">${jsonScript(map)}</script>`,
  { scripts: raw('<script src="/static/stok.js?v=1"></script>') });
}

const netLabel = (n) => (n < 0 ? html`<span class="badge bad">RUGI</span>` : n > 0 ? html`<span class="badge ok">LEBIH</span>` : html`<span class="badge">SESUAI</span>`);
const netCls = (n) => (n < 0 ? 'neg' : n > 0 ? 'pos-n' : '');

function opnameList(c, rows, total, pageNo, per) {
  return page(c, 'Stok opname', html`
  <div class="head"><h1>Stok opname</h1><a class="btn pri" href="/app/opname/baru">+ Opname baru</a></div>
  <p class="mut">Hitung stok fisik di rak/gudang, bandingkan dengan stok sistem. Selisih dinilai memakai <b>harga modal</b> supaya terlihat rugi atau tidaknya. Setelah disimpan, stok sistem otomatis disesuaikan.</p>
  <div class="card scroll"><table><tr><th>Kode</th><th>Tanggal</th><th>Petugas</th><th class="r">Produk dihitung</th><th class="r">Ada selisih</th><th class="r">Rugi</th><th class="r">Lebih</th><th class="r">Selisih bersih</th><th></th></tr>
   ${rows.map((o) => html`<tr><td><a href="/app/opname/${o.id}">${o.code}</a></td><td>${fmtDateTime(o.created_at)}</td><td>${o.user_name || ''}</td><td class="r">${o.item_count}</td><td class="r">${o.diff_items}</td>
    <td class="r neg">${o.loss_value ? rupiah(o.loss_value) : '-'}</td><td class="r pos-n">${o.gain_value ? rupiah(o.gain_value) : '-'}</td><td class="r"><b class="${netCls(o.net_value)}">${rupiah(o.net_value)}</b> ${netLabel(o.net_value)}</td><td class="r"><a class="btn sm" href="/app/opname/${o.id}">Detail</a></td></tr>`)}
   ${rows.length ? '' : html`<tr><td colspan="9" class="mut">Belum ada stok opname.</td></tr>`}</table>${pager(c, total, per, pageNo)}</div>`);
}

function opnameForm(c, products, bm, old = {}) {
  const added = {};   // baris tambahan (tanggal expired baru) dari isian sebelumnya bila validasi gagal
  for (const [k, v] of Object.entries(old)) { const m = /^n([dc])_(\d+)_(\d+)$/.exec(k); if (m) (added[m[2] + '_' + m[3]] = added[m[2] + '_' + m[3]] || { pid: +m[2], k: +m[3] })[m[1]] = v; }
  const meta = (p) => ({ 'data-pid': p.id, 'data-cost': p.cost_price, 'data-s': (p.name + ' ' + (p.sku || '') + ' ' + (p.barcode || '')).toLowerCase() });
  const rowAttrs = (p, sys) => raw(`data-pid="${p.id}" data-cost="${p.cost_price}" data-sys="${sys}" data-s="${esc((p.name + ' ' + (p.sku || '') + ' ' + (p.barcode || '')).toLowerCase())}"`);
  return page(c, 'Opname baru', html`
  <div class="head"><h1>Stok opname baru</h1><a class="btn" href="/app/opname">← Riwayat</a></div>
  <div class="alert info">Stok dihitung <b>per tanggal expired</b>: isi <b>Stok fisik</b> pada baris tanggal expired yang sesuai. Barang dengan tanggal expired yang belum tercatat? Klik <b>+ Tanggal expired</b> pada produknya. Baris yang dikosongkan tidak diubah. Sebaiknya lakukan saat tidak ada transaksi.</div>
  <form method="post" action="/app/opname">${csrf(c)}
   <div class="card"><div class="row"><div class="f"><label>Cari produk</label><input id="opq" placeholder="Nama / SKU / barcode" autocomplete="off"></div>
    <div class="f"><label>Catatan opname</label><input name="note" maxlength="150" placeholder="mis. opname akhir bulan" value="${old.note || ''}"></div></div></div>
   <div class="card scroll"><table id="optable"><tr><th>Produk</th><th>Tanggal expired</th><th class="r">Stok sistem</th><th class="r">Stok fisik</th><th class="r">Selisih</th><th class="r">Modal / unit</th><th class="r">Nilai selisih</th></tr>
   ${products.map((p) => { const bs = bm[p.id] || []; const lines = bs.length ? bs.map((b) => ({ name: 'c_' + b.id, exp: b.expiry, sys: b.qty })) : [{ name: 'c0_' + p.id, exp: '', sys: 0 }];
     return lines.map((l, i) => html`<tr ${rowAttrs(p, l.sys)}><td>${i === 0 ? html`<b>${p.name}</b><div class="mut" style="font-size:12px">${p.sku ? 'SKU ' + p.sku + ' · ' : ''}${p.barcode ? p.barcode + ' · ' : ''}${p.category || ''}</div><button type="button" class="btn sm" data-addexp="${p.id}" style="margin-top:4px">+ Tanggal expired</button>` : html`<span class="mut">↳ ${p.name}</span>`}</td>
      <td>${l.exp ? html`${fmtExp(l.exp)} ${expBadge(l.exp)}` : html`<span class="mut">Tanpa expired</span>`}</td><td class="r">${l.sys} ${p.unit}</td>
      <td class="r"><input class="cnt" type="number" min="0" step="1" inputmode="numeric" name="${l.name}" value="${old[l.name] !== undefined ? old[l.name] : ''}"></td><td class="r dq">-</td><td class="r">${rupiah(p.cost_price)}</td><td class="r dv">-</td></tr>`); })}
   ${products.length ? '' : html`<tr><td colspan="7" class="mut">Belum ada produk.</td></tr>`}</table></div>
   <div class="sticky-sum"><div><span class="mut">Dihitung</span> <b id="opn">0</b> baris</div><div><span class="mut">Rugi (kurang)</span> <b class="neg" id="oploss">Rp 0</b></div><div><span class="mut">Lebih</span> <b class="pos-n" id="opgain">Rp 0</b></div>
    <div><span class="mut">Selisih bersih</span> <b id="opnet">Rp 0</b> <span id="oplabel"></span></div><button class="btn pri" id="opsave" data-confirm-msg="Simpan opname dan sesuaikan stok sistem dengan stok fisik?">Simpan opname</button></div>
  </form>
  <script type="application/json" id="opold">${jsonScript(Object.values(added))}</script>`,
  { scripts: raw('<script src="/static/opname.js?v=2"></script>') });
}

function opnameShow(c, o, items) {
  const gt = items.filter((i) => i.diff_qty !== 0).length;
  return page(c, 'Opname ' + o.code, html`
  <div class="head"><h1>Opname ${o.code}</h1><div><a class="btn" href="/app/opname">← Riwayat</a> <a class="btn ok" href="/app/opname/${o.id}/export">⬇ Unduh Excel</a></div></div>
  <div class="grid g4"><div class="stat"><span>Produk dihitung</span><b>${o.item_count}</b></div><div class="stat"><span>Produk selisih</span><b>${gt}</b></div>
   <div class="stat"><span>Total rugi (kurang)</span><b class="neg">${rupiah(o.loss_value)}</b></div><div class="stat"><span>Total lebih</span><b class="pos-n">${rupiah(o.gain_value)}</b></div></div>
  <div class="card" style="margin-top:14px"><div class="sum big"><span>Selisih bersih (harga modal)</span><b class="${netCls(o.net_value)}">${rupiah(o.net_value)}</b></div>
   <p style="margin:6px 0 0">${o.net_value < 0 ? html`<span class="badge bad">RUGI</span> Nilai stok yang hilang/kurang lebih besar daripada yang lebih.` : o.net_value > 0 ? html`<span class="badge ok">LEBIH</span> Stok fisik lebih banyak daripada catatan sistem.` : html`<span class="badge">SESUAI</span> Stok fisik sama dengan stok sistem.`}</p>
   <p class="mut" style="margin:6px 0 0">${fmtDateTime(o.created_at)} · Petugas: ${o.user_name || '-'}${o.note ? ' · ' + o.note : ''}</p></div>
  <div class="card scroll"><table><tr><th>Produk</th><th>Tanggal expired</th><th class="r">Stok sistem</th><th class="r">Stok fisik</th><th class="r">Selisih</th><th class="r">Modal / unit</th><th class="r">Nilai selisih</th><th>Status</th></tr>
   ${items.map((i) => html`<tr><td>${i.name}</td><td>${i.expiry_date ? fmtExp(i.expiry_date) : html`<span class="mut">Tanpa expired</span>`}</td><td class="r">${i.system_qty}</td><td class="r">${i.counted_qty}</td><td class="r ${netCls(i.diff_qty)}">${i.diff_qty > 0 ? '+' : ''}${i.diff_qty}</td><td class="r">${rupiah(i.cost)}</td>
    <td class="r ${netCls(i.diff_value)}"><b>${rupiah(i.diff_value)}</b></td><td>${i.diff_qty < 0 ? html`<span class="badge bad">Rugi</span>` : i.diff_qty > 0 ? html`<span class="badge ok">Lebih</span>` : html`<span class="badge">Sesuai</span>`}</td></tr>`)}</table></div>`);
}

function salesList(c, rows, total, pageNo, per, f) {
  const owner = c.user.role === 'owner';
  return page(c, 'Penjualan', html`
  <div class="head"><h1>Riwayat penjualan</h1></div>
  <form class="card row" method="get"><div><label>Tanggal</label><input type="date" name="date" value="${f.date}"></div><div><label>Cari invoice / pelanggan</label><input name="q" value="${f.q}"></div>
   <div style="flex:0 0 auto;align-self:flex-end"><button class="btn">Tampilkan</button> <a class="btn" href="/app/penjualan">Reset</a></div></form>
  <div class="card scroll"><table><tr><th>Invoice</th><th>Waktu</th><th>Kasir</th><th>Pelanggan</th><th>Metode</th><th class="r">Diskon</th><th class="r">Total</th>${owner ? html`<th class="r">Laba</th>` : ''}</tr>
   ${rows.map((s) => html`<tr><td><a href="/app/penjualan/${s.id}">${s.invoice_no}</a></td><td>${fmtDateTime(s.created_at)}</td><td>${s.cashier || ''}</td><td>${s.customer_name || ''}</td><td>${METHODS[s.payment_method] || s.payment_method}</td>
    <td class="r">${s.discount_amount ? rupiah(s.discount_amount) : '-'}</td><td class="r"><b>${rupiah(s.total)}</b></td>${owner ? html`<td class="r">${rupiah(s.profit)}</td>` : ''}</tr>`)}
   ${rows.length ? '' : html`<tr><td colspan="8" class="mut">Tidak ada transaksi.</td></tr>`}</table>${pager(c, total, per, pageNo)}</div>`);
}

// Faktur (halaman mandiri, siap cetak: thermal 58/80 mm atau A4)
function invoice(c, { store, sale, items, cashier, paper, autoPrint, sample }) {
  const a4 = paper === 'a4';
  const width = paper === '58' ? '54mm' : paper === '80' ? '76mm' : '185mm';
  const fs = a4 ? '13px' : paper === '58' ? '10.5px' : '12px';
  const socials = [['IG', store.instagram], ['FB', store.facebook], ['TikTok', store.tiktok], ['WA', store.whatsapp], ['Web', store.website]].filter((s) => s[1]);
  const disc = sale.discount_type === 'percent' ? `Diskon ${String(sale.discount_value).replace('.', ',')}%` : 'Diskon';
  const base = (p) => `?paper=${p}`;
  return html`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Faktur ${sale.invoice_no}</title>
<style>
@page{size:${a4 ? 'A4' : paper + 'mm auto'};margin:${a4 ? '12mm' : '2mm'}}
*{box-sizing:border-box}body{margin:0;background:#eceff4;font-family:${a4 ? 'system-ui,Arial,sans-serif' : '"Courier New",ui-monospace,monospace'};font-size:${fs};color:#000}
.bar{max-width:${a4 ? '800px' : '420px'};margin:10px auto;display:flex;gap:6px;flex-wrap:wrap;font:14px system-ui,sans-serif}
.bar a,.bar button{border:1px solid #cbd2dc;background:#fff;border-radius:8px;padding:7px 12px;color:#1c2433;text-decoration:none;cursor:pointer;font:inherit}
.bar .p{background:#1d4ed8;color:#fff;border-color:#1d4ed8}.bar .on{background:#e8efff;font-weight:600}
.paper{width:${width};margin:0 auto 20px;background:#fff;padding:${a4 ? '14mm' : '3mm'} ${a4 ? '14mm' : '2mm'};line-height:1.35}
.c{text-align:center}.logo{max-width:${a4 ? '120px' : '46mm'};max-height:${a4 ? '90px' : '22mm'};margin:0 auto 4px;display:block;object-fit:contain;-webkit-print-color-adjust:exact;print-color-adjust:exact${a4 ? '' : ';filter:grayscale(1) contrast(1.4)'}}
h1{font-size:${a4 ? '20px' : '15px'};margin:2px 0}hr{border:0;border-top:1px dashed #000;margin:6px 0}
.l{display:flex;justify-content:space-between;gap:8px}.it{margin:3px 0}.b{font-weight:700}.big{font-size:${a4 ? '16px' : '14px'}}.sm{font-size:${a4 ? '12px' : '10px'}}
@media print{body{background:#fff}.bar{display:none}.paper{margin:0;width:100%;padding:0}}
</style></head><body>
<div class="bar"><button class="p" onclick="window.print()">🖨 Cetak</button>
 ${['58', '80', 'a4'].map((p) => html`<a class="${p === paper ? 'on' : ''}" href="${base(p)}">${p === 'a4' ? 'A4' : p + ' mm'}</a>`)}
 ${sample ? html`<a href="/app/pengaturan">← Pengaturan</a>` : html`<a href="/app/kasir">Kasir</a><a href="/app/penjualan">Riwayat</a>`}</div>
<div class="paper">
 <div class="c">${store.logo_mime ? html`<img class="logo" src="/media/store/${store.id}" alt="">` : ''}<h1>${store.name}</h1>
  ${store.address ? html`<div>${store.address}</div>` : ''}${store.phone ? html`<div>Telp: ${store.phone}</div>` : ''}</div>
 <hr><div class="l sm"><span>No</span><span>${sale.invoice_no}</span></div><div class="l sm"><span>Tanggal</span><span>${fmtDateTime(sale.created_at)}</span></div>
 <div class="l sm"><span>Kasir</span><span>${cashier || '-'}</span></div>${sale.customer_name ? html`<div class="l sm"><span>Pelanggan</span><span>${sale.customer_name}</span></div>` : ''}<hr>
 ${items.map((i) => html`<div class="it"><div>${i.name}</div><div class="l"><span>${i.qty} x ${numfmt(i.price)}</span><span>${numfmt(i.subtotal)}</span></div></div>`)}<hr>
 <div class="l"><span>Subtotal</span><span>${numfmt(sale.subtotal)}</span></div>
 ${sale.discount_amount > 0 ? html`<div class="l"><span>${disc}</span><span>-${numfmt(sale.discount_amount)}</span></div>` : ''}
 <div class="l b big"><span>TOTAL</span><span>${rupiah(sale.total)}</span></div>
 <div class="l"><span>Bayar (${METHODS[sale.payment_method] || sale.payment_method})</span><span>${numfmt(sale.paid)}</span></div>
 <div class="l"><span>Kembali</span><span>${numfmt(sale.change_amount)}</span></div><hr>
 <div class="c">${socials.map((s) => html`<div class="sm">${s[0]}: ${s[1]}</div>`)}${store.footer_note ? html`<div style="margin-top:4px">${store.footer_note}</div>` : ''}</div>
</div>
${autoPrint ? raw('<script>window.addEventListener("load",function(){setTimeout(function(){window.print()},350)})</script>') : ''}
</body></html>`;
}

module.exports = { dashboard, pos, productList, productForm, stockPage, salesList, invoice, opnameList, opnameForm, opnameShow, METHODS };
