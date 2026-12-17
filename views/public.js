const { html, raw } = require('../lib/html');
const { rupiah, fmtDate } = require('../lib/util');
const { page, csrf, statusBadge, BRAND } = require('./layout');

const durText = (p) => (p.lifetime ? 'Seumur hidup' : p.duration_days + ' hari');
const limitText = (p) => [p.max_admins ? `${p.max_admins} admin` : 'admin tanpa batas', p.max_cashiers ? `${p.max_cashiers} kasir` : 'kasir tanpa batas', p.max_products ? `maks. ${p.max_products} produk` : 'produk tanpa batas'].join(' · ');

function landing(c, plans, support) {
  const paid = plans.filter((p) => p.kind === 'paid'), free = plans.filter((p) => p.kind !== 'paid');
  return page(c, 'Aplikasi Kasir', html`
  <section class="hero"><h1>${BRAND()} — kasir online untuk toko, rumah makan &amp; swalayan</h1>
    <p class="mut">Catat penjualan, kelola stok &amp; stok opname, scan barcode, cetak faktur dengan logo toko, dan lihat laporan harian, bulanan, dan tahunan. Coba gratis dulu, atau langsung berlangganan lewat QRIS / transfer bank.</p>
    <p>${c.user ? html`<a class="btn pri" href="${c.user.role === 'developer' ? '/dev' : '/app'}">Buka aplikasi</a>` : html`<a class="btn" href="/login">Sudah punya akun? Masuk</a>`}</p></section>
  ${free.length ? html`<h2 style="text-align:center">Coba gratis</h2><div class="grid g3">${free.map((p) => html`<div class="card plan"><h3>${p.name} <span class="chip">${p.kind === 'demo' ? 'Demo' : 'Gratis'}</span></h3><div class="price">Gratis</div>
     <div class="mut">${durText(p)}</div><div class="mut" style="font-size:13px">${limitText(p)}</div><p>${p.description || ''}</p><a class="btn pri" href="/coba/${p.id}">Coba gratis</a></div>`)}</div>` : ''}
  <h2 style="text-align:center;margin-top:24px">Paket langganan</h2>
  ${paid.length ? html`<div class="grid g3">${paid.map((p) => html`<div class="card plan"><h3>${p.name}</h3><div class="price">${rupiah(p.price)}</div>
     <div class="mut">${durText(p)}</div><div class="mut" style="font-size:13px">${limitText(p)}</div><p>${p.description || ''}</p>
     <a class="btn pri" href="/pesan/${p.id}">Pesan paket ini</a></div>`)}</div>` : html`<div class="card">Belum ada paket berbayar tersedia.</div>`}
  ${support ? html`<p class="mut" style="text-align:center;margin-top:24px">Butuh bantuan? Hubungi WhatsApp <a href="https://wa.me/${support.replace(/\D/g, '')}">${support}</a></p>` : ''}`);
}

function freeForm(c, plan, old = {}) {
  return page(c, 'Coba gratis', html`
  <div class="head"><h1>Coba gratis: ${plan.name}</h1></div>
  <div class="grid g2"><form class="card" method="post" action="/coba/${plan.id}">${csrf(c)}
    <div class="f"><label>Nama toko / usaha</label><input name="store_name" required maxlength="100" value="${old.store_name || ''}"></div>
    <div class="f"><label>Nama pemilik</label><input name="customer_name" required maxlength="100" value="${old.customer_name || ''}"></div>
    <div class="row"><div class="f"><label>Email (untuk login)</label><input type="email" name="email" required maxlength="150" value="${old.email || ''}"></div>
    <div class="f"><label>Nomor HP / WhatsApp</label><input name="phone" required inputmode="tel" placeholder="08xxxxxxxxxx" maxlength="20" value="${old.phone || ''}"></div></div>
    <button class="btn pri">Buat akun gratis</button></form>
  <div class="card"><h3>Ringkasan</h3><div class="sum"><span>Paket</span><b>${plan.name}</b></div><div class="sum"><span>Masa aktif</span><b>${durText(plan)}</b></div>
   <div class="sum"><span>Batas</span><span style="text-align:right">${limitText(plan)}</span></div><div class="sum big"><span>Biaya</span><b>Gratis</b></div>
   <p class="hint">${plan.kind === 'demo' ? 'Paket demo hanya bisa dipakai sekali per email/nomor HP. Setelah demo berakhir, Anda dapat memilih paket berlangganan.' : ''} Akun langsung dibuat dan dikirim ke WhatsApp/email Anda.</p></div></div>`);
}

function signupDone(c, s) {
  if (s.pending) return page(c, 'Permintaan diterima', html`<div class="card" style="max-width:560px;margin:20px auto"><h1>Permintaan diterima ✓</h1><p>Permintaan akun <b>${s.store}</b> sudah masuk. Developer akan menyetujui dan akun dikirim ke WhatsApp/email Anda.</p><a class="btn" href="/">Kembali ke beranda</a></div>`);
  return page(c, 'Akun dibuat', html`<div class="card" style="max-width:560px;margin:20px auto;border-color:var(--ok)"><h1>Akun berhasil dibuat ✓</h1>
   <p>Toko <b>${s.store}</b> · paket ${s.plan}. Aktif sampai <b>${s.expires}</b>.</p>
   <div class="pre" id="cred">Login: ${s.base}/login\nEmail: ${s.email}\nPassword: ${s.password}</div>
   <p class="hint">Simpan password ini sekarang — hanya ditampilkan sekali di halaman ini. ${s.sent.email || s.sent.whatsapp ? 'Salinan sudah dikirim ke ' + [s.sent.email ? 'email' : '', s.sent.whatsapp ? 'WhatsApp' : ''].filter(Boolean).join(' & ') + ' Anda.' : ''}</p>
   <p><button type="button" class="btn sm" data-copy="#cred">Salin</button> <a class="btn pri" href="/login">Masuk sekarang</a></p></div>`);
}

function orderForm(c, plan, old = {}) {
  return page(c, 'Pesan paket', html`
  <div class="head"><h1>Pesan: ${plan.name}</h1></div>
  <div class="grid g2"><form class="card" method="post" action="/pesan/${plan.id}">${csrf(c)}
    <div class="f"><label>Nama toko / usaha</label><input name="store_name" required maxlength="100" value="${old.store_name || ''}"></div>
    <div class="f"><label>Nama pemilik</label><input name="customer_name" required maxlength="100" value="${old.customer_name || ''}"></div>
    <div class="row"><div class="f"><label>Email (untuk login &amp; menerima akun)</label><input type="email" name="email" required maxlength="150" value="${old.email || ''}"></div>
    <div class="f"><label>Nomor HP / WhatsApp</label><input name="phone" required inputmode="tel" placeholder="08xxxxxxxxxx" maxlength="20" value="${old.phone || ''}"></div></div>
    <button class="btn pri">Lanjut ke pembayaran QRIS</button></form>
  <div class="card"><h3>Ringkasan</h3><div class="sum"><span>Paket</span><b>${plan.name}</b></div><div class="sum"><span>Durasi</span><b>${plan.duration_days} hari</b></div>
    <div class="sum big"><span>Harga</span><b>${rupiah(plan.price)}</b></div><p class="hint">Akun toko dikirim ke WhatsApp &amp; email setelah pembayaran dikonfirmasi developer.</p></div></div>`);
}

function payPage(c, o, plan, cfg, note) {
  const open = o.status !== 'paid', both = cfg.qris && cfg.transfer, first = cfg.qris ? 'qris' : 'transfer';
  return page(c, 'Pembayaran ' + o.code, html`
  <div class="head"><h1>Pembayaran ${o.code}</h1>${statusBadge(o.status)}</div>
  <div class="grid g2">
   <div class="card"><h3>Detail pesanan</h3>
    <div class="sum"><span>Toko</span><b>${o.store_name}</b></div><div class="sum"><span>Paket</span><b>${plan ? plan.name : '-'}</b></div>
    <div class="sum"><span>Harga paket</span><span>${rupiah(o.price)}</span></div><div class="sum"><span>Kode unik</span><span>${rupiah(o.unique_code)}</span></div>
    <div class="sum big"><span>Total bayar</span><b>${rupiah(o.total)}</b></div>
    <p class="hint">Bayar <b>tepat sesuai total</b> (termasuk kode unik) agar mudah dicocokkan.</p>${note ? html`<div class="pre" style="margin-top:10px">${note}</div>` : ''}</div>
   ${open ? html`<form class="card" method="post" action="/bayar/${o.code}" id="payform">${csrf(c)}<input type="hidden" name="proof" id="proof">
    <h3>Pilih cara pembayaran</h3>
    ${!cfg.qris && !cfg.transfer ? html`<div class="alert warn">Metode pembayaran belum diatur developer. Hubungi developer.</div>` : ''}
    ${both ? html`<div class="seg" style="margin-bottom:12px"><label><input type="radio" name="method" value="qris" checked><span>QRIS</span></label><label><input type="radio" name="method" value="transfer"><span>Transfer bank</span></label></div>`
      : html`<input type="hidden" name="method" value="${first}">`}
    ${cfg.qris ? html`<div class="pm" data-pm="qris"><img class="qris" src="/media/qris?t=${Math.floor(Date.now() / 60000)}" alt="QRIS"><p class="hint">Scan dengan aplikasi bank / e-wallet apa pun.</p></div>` : ''}
    ${cfg.transfer ? html`<div class="pm" data-pm="transfer" ${both ? 'style="display:none"' : ''}><p class="hint" style="margin-top:0">Transfer ke salah satu rekening berikut, lalu pilih rekening yang Anda pakai:</p>
      ${cfg.banks.map((b, i) => html`<label class="bank" style="cursor:pointer;color:var(--ink)"><span><input type="radio" name="bank" value="${b.id}" ${i === 0 ? 'checked' : ''}> <b>${b.bank}</b><br><span class="mut" style="font-size:13px">a.n. ${b.account_name}</span></span><span><b class="mono" id="acc${b.id}">${b.account_no}</b> <button type="button" class="btn sm" data-copy="#acc${b.id}">Salin</button></span></label>`)}</div>` : ''}
    ${o.status === 'review' ? html`<div class="alert info">Bukti sudah diterima. Menunggu verifikasi developer — halaman ini diperbarui otomatis.</div>` : ''}
    ${o.status === 'rejected' ? html`<div class="alert error">Pembayaran ditolak${o.note ? ': ' + o.note : ''}. Unggah ulang bukti yang benar.</div>` : ''}
    <h3 style="margin-top:14px">Sudah membayar?</h3>
    <div class="f"><label>Unggah bukti transfer / screenshot pembayaran</label><input type="file" accept="image/*" data-img data-target="#proof" data-preview="#pv" data-max="1100" required></div>
    <img id="pv" style="display:none;max-width:220px;border-radius:8px;margin-bottom:10px" alt="">
    <button class="btn pri">Kirim bukti pembayaran</button></form>`
    : html`<div class="card"><div class="alert success">Pembayaran terverifikasi. Detail akun sudah dikirim ke WhatsApp/email Anda. <a href="/login">Masuk di sini</a>.</div></div>`}</div>`,
    { head: open ? raw('<meta http-equiv="refresh" content="45">') : '', scripts: open && both ? raw('<script src="/static/pay.js?v=1"></script>') : '' });
}

function loginPage(c, old = {}) {
  return page(c, 'Masuk', html`
  <div style="max-width:400px;margin:30px auto"><div class="card"><h1>Masuk</h1>
   <form method="post" action="/login">${csrf(c)}<div class="f"><label>Email</label><input type="email" name="email" required autofocus value="${old.email || ''}"></div>
   <div class="f"><label>Password</label><input type="password" name="password" required></div>
   <button class="btn pri lg">Masuk</button></form></div>
   <p class="mut" style="text-align:center">Belum punya akun? <a href="/">Lihat paket langganan</a></p></div>`);
}

module.exports = { landing, freeForm, signupDone, orderForm, payPage, loginPage, durText };
