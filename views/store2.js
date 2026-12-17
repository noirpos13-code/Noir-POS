const { html } = require('../lib/html');
const U = require('../lib/util');
const { rupiah, numfmt, fmtDateTime, fmtDate } = U;
const { page, csrf, statusBadge } = require('./layout');

function reports(c, r) {
  const tabs = [['daily', 'Harian'], ['monthly', 'Bulanan'], ['yearly', 'Tahunan']];
  const input = r.type === 'daily' ? html`<input type="date" name="period" value="${r.period}">` : r.type === 'monthly' ? html`<input type="month" name="period" value="${r.period}">` : html`<input type="number" name="period" min="2000" max="2100" value="${r.period}">`;
  const s = r.sum;
  return page(c, 'Laporan', html`
  <div class="head"><h1>Laporan penjualan</h1></div>
  <div class="tabs">${tabs.map((t) => html`<a class="${r.type === t[0] ? 'on' : ''}" href="/app/laporan?type=${t[0]}">${t[1]}</a>`)}</div>
  <form class="card row" method="get" action="/app/laporan"><input type="hidden" name="type" value="${r.type}"><div><label>Periode</label>${input}</div>
   <div style="flex:0 0 auto;align-self:flex-end"><button class="btn pri">Tampilkan</button>
   <a class="btn ok" href="/app/laporan/export?type=${r.type}&period=${r.period}">⬇ Unduh Excel (.xlsx)</a></div></form>
  <h2>${r.label}</h2>
  <div class="grid g4"><div class="stat"><span>Jumlah transaksi</span><b>${s.count}</b></div><div class="stat"><span>Penjualan kotor</span><b>${rupiah(s.subtotal)}</b></div>
   <div class="stat"><span>Total diskon</span><b>${rupiah(s.discount)}</b></div><div class="stat"><span>Penjualan bersih</span><b>${rupiah(s.total)}</b></div>
   <div class="stat"><span>Total modal (HPP)</span><b>${rupiah(s.cost)}</b></div><div class="stat"><span>Keuntungan</span><b style="color:${s.profit >= 0 ? 'var(--ok)' : 'var(--bad)'}">${rupiah(s.profit)}</b></div>
   <div class="stat"><span>Margin dari penjualan</span><b>${(s.margin * 100).toFixed(1).replace('.', ',')}%</b></div>
   <div class="stat"><span>Rata-rata / transaksi</span><b>${rupiah(s.count ? s.total / s.count : 0)}</b></div></div>
  ${r.groups.length ? html`<div class="card scroll" style="margin-top:16px"><h2>Rincian ${r.type === 'monthly' ? 'per hari' : 'per bulan'}</h2><table><tr><th>${r.type === 'monthly' ? 'Tanggal' : 'Bulan'}</th><th class="r">Transaksi</th><th class="r">Diskon</th><th class="r">Penjualan</th><th class="r">Modal</th><th class="r">Keuntungan</th></tr>
    ${r.groups.map((g) => html`<tr><td>${g.label}</td><td class="r">${g.count}</td><td class="r">${rupiah(g.discount)}</td><td class="r">${rupiah(g.total)}</td><td class="r">${rupiah(g.cost)}</td><td class="r"><b>${rupiah(g.profit)}</b></td></tr>`)}</table></div>` : ''}
  <div class="grid g2" style="margin-top:16px"><div class="card scroll"><h2>Produk terlaris</h2>${r.top.length ? html`<table><tr><th>Produk</th><th class="r">Terjual</th><th class="r">Omzet</th><th class="r">Laba</th></tr>${r.top.map((t) => html`<tr><td>${t.name}</td><td class="r">${t.qty}</td><td class="r">${rupiah(t.revenue)}</td><td class="r">${rupiah(t.profit)}</td></tr>`)}</table>` : html`<p class="mut">Belum ada data.</p>`}</div>
   <div class="card scroll"><h2>Transaksi${r.sales.length > 100 ? ' (100 terakhir)' : ''}</h2>${r.sales.length ? html`<table><tr><th>Invoice</th><th>Waktu</th><th class="r">Total</th><th class="r">Laba</th></tr>${r.sales.slice(-100).reverse().map((x) => html`<tr><td><a href="/app/penjualan/${x.id}">${x.invoice_no}</a></td><td>${fmtDateTime(x.created_at)}</td><td class="r">${rupiah(x.total)}</td><td class="r">${rupiah(x.profit)}</td></tr>`)}</table>` : html`<p class="mut">Belum ada transaksi.</p>`}</div></div>`);
}

function settings(c, s, old = {}) {
  const v = (k, d = '') => (old[k] !== undefined ? old[k] : s[k] ?? d);
  return page(c, 'Pengaturan toko', html`
  <div class="head"><h1>Pengaturan toko &amp; faktur</h1><a class="btn" href="/app/pengaturan/contoh" target="_blank">Lihat contoh faktur</a></div>
  <form class="card" method="post" action="/app/pengaturan">${csrf(c)}<input type="hidden" name="logo" id="logo">
   <div class="f"><label>Nama toko *</label><input name="name" required maxlength="100" value="${v('name')}"></div>
   <div class="row"><div class="f"><label>Alamat</label><input name="address" maxlength="200" value="${v('address')}"></div><div class="f"><label>Telepon</label><input name="phone" maxlength="30" value="${v('phone')}"></div></div>
   <div class="f"><label>Logo toko (tampil di faktur)</label>${s.logo_mime ? html`<img src="/media/store/${s.id}?v=${s.id}" style="max-height:70px;display:block;margin-bottom:8px;background:#fff;border:1px solid var(--line);border-radius:8px;padding:4px" alt="">` : ''}
    <input type="file" accept="image/*" data-img data-target="#logo" data-preview="#lp" data-max="320" data-png="1" data-remove="#rmlogo"><img id="lp" style="display:none;max-height:70px;margin-top:8px" alt="">
    ${s.logo_mime ? html`<label style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" id="rmlogo" name="remove_logo" value="1"> Hapus logo</label>` : ''}</div>
   <h3>Media sosial (tampil di faktur)</h3>
   <div class="row"><div class="f"><label>Instagram</label><input name="instagram" maxlength="80" placeholder="@tokosaya" value="${v('instagram')}"></div><div class="f"><label>Facebook</label><input name="facebook" maxlength="80" value="${v('facebook')}"></div></div>
   <div class="row"><div class="f"><label>TikTok</label><input name="tiktok" maxlength="80" placeholder="@tokosaya" value="${v('tiktok')}"></div><div class="f"><label>WhatsApp</label><input name="whatsapp" maxlength="30" value="${v('whatsapp')}"></div><div class="f"><label>Website</label><input name="website" maxlength="120" value="${v('website')}"></div></div>
   <div class="f"><label>Catatan kaki faktur</label><input name="footer_note" maxlength="160" value="${v('footer_note')}"></div>
   <h3>Printer</h3><div class="row"><div class="f"><label>Ukuran kertas faktur</label><select name="paper">${[['58', 'Thermal 58 mm'], ['80', 'Thermal 80 mm'], ['a4', 'Printer biasa A4']].map((o) => html`<option value="${o[0]}" ${v('paper') === o[0] ? 'selected' : ''}>${o[1]}</option>`)}</select></div>
    <div class="f"><label style="margin-top:22px;display:flex;gap:6px;align-items:center"><input type="checkbox" name="auto_print" value="1" ${(old.name !== undefined ? old.auto_print : s.auto_print) ? 'checked' : ''}> Langsung buka dialog cetak setelah transaksi</label></div></div>
   <p class="hint">Cetak memakai printer yang terpasang di komputer/HP kasir (pilih printer thermal Anda di dialog cetak browser; matikan “Headers and footers” dan atur margin “None”).</p>
   <button class="btn pri">Simpan pengaturan</button></form>`);
}

function accounts(c, cfg, rows, plan) {
  const count = rows.length, lim = plan ? plan[cfg.col] : 0, isAdmin = cfg.role === 'admin';
  return page(c, 'Akun ' + cfg.noun, html`
  <div class="head"><h1>Akun ${cfg.noun}</h1><a class="btn pri" href="${cfg.base}/baru">+ Tambah akun ${cfg.noun}</a></div>
  <p class="mut">Paket Anda: ${plan ? plan.name : '-'} · ${count} akun ${cfg.noun}${lim ? ' dari maksimal ' + lim : ' (tanpa batas)'}.
   ${isAdmin ? 'Admin dapat mengelola produk, menambah stok, stok opname, scan barcode, dan merangkap kasir. Admin tidak dapat memperpanjang langganan dan tidak dapat mengubah password sendiri — password admin hanya bisa diubah oleh Anda (pemilik) lewat tombol Edit.' : 'Perubahan password kasir diajukan oleh kasir sendiri lewat menu Password dan harus disetujui developer.'}</p>
  <div class="card scroll"><table><tr><th>Nama</th><th>Email</th><th>HP</th><th>Status</th><th></th></tr>
   ${rows.map((u) => html`<tr><td>${u.name}</td><td>${u.email}</td><td>${u.phone || ''}</td><td><span class="badge ${u.is_active ? 'ok' : 'bad'}">${u.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
    <td class="r" style="white-space:nowrap"><a class="btn sm" href="${cfg.base}/${u.id}/edit">Edit</a>
     <form method="post" action="${cfg.base}/${u.id}/hapus" style="display:inline" data-confirm="Hapus akun ${u.name}?">${csrf(c)}<button class="btn sm bad">Hapus</button></form></td></tr>`)}
   ${rows.length ? '' : html`<tr><td colspan="5" class="mut">Belum ada akun ${cfg.noun}.</td></tr>`}</table></div>`);
}

function accountForm(c, cfg, u, old = {}) {
  const edit = !!u, isAdmin = cfg.role === 'admin', v = (k, d = '') => (old[k] !== undefined ? old[k] : u ? u[k] ?? d : d);
  return page(c, (edit ? 'Edit ' : 'Tambah ') + cfg.noun, html`
  <div class="head"><h1>${edit ? 'Edit' : 'Tambah'} akun ${cfg.noun}</h1><a class="btn" href="${cfg.base}">← Kembali</a></div>
  <form class="card" style="max-width:520px" method="post" action="${edit ? cfg.base + '/' + u.id : cfg.base}">${csrf(c)}
   <div class="f"><label>Nama *</label><input name="name" required maxlength="100" value="${v('name')}"></div>
   <div class="f"><label>Email (untuk login) *</label><input type="email" name="email" ${edit ? 'disabled' : 'required'} maxlength="150" value="${v('email')}"></div>
   <div class="f"><label>Nomor HP</label><input name="phone" maxlength="20" value="${v('phone')}"></div>
   ${edit ? html`<div class="f"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="is_active" value="1" ${(old.name !== undefined ? old.is_active : u.is_active) ? 'checked' : ''}> Akun aktif</label></div>
     ${isAdmin ? html`<div class="f"><label>Ganti password admin (kosongkan jika tidak diganti)</label><input type="password" name="new_password" minlength="8" autocomplete="new-password"><div class="hint">Berlaku langsung, tanpa persetujuan developer. Hanya pemilik yang bisa mengubah password admin.</div></div>` : ''}`
    : html`<div class="f"><label>Password awal * (min. 8 karakter)</label><input type="password" name="password" required minlength="8" autocomplete="new-password"><div class="hint">${isAdmin ? 'Password admin hanya bisa diubah oleh pemilik (lewat halaman Edit).' : 'Setelah dibuat, perubahan password harus lewat persetujuan developer.'}</div></div>`}
   <button class="btn pri">Simpan</button></form>`);
}

function subscription(c, store, plan, plans, orders) {
  const days = store.expires_at ? Math.ceil((store.expires_at - Date.now()) / 86400000) : 0;
  const active = store.is_active && (!store.expires_at || days > 0);
  return page(c, 'Langganan', html`
  <div class="head"><h1>Langganan</h1></div>
  <div class="card"><div class="grid g3"><div><span class="mut">Status</span><div><span class="badge ${active ? 'ok' : 'bad'}">${store.is_active ? (active ? 'Aktif' : 'Berakhir') : 'Dinonaktifkan'}</span></div></div>
   <div><span class="mut">Paket</span><div><b>${plan ? plan.name : '-'}</b></div></div><div><span class="mut">Berlaku sampai</span><div><b>${store.expires_at ? fmtDate(store.expires_at) : 'Seumur hidup'}</b>${active && store.expires_at ? html` <span class="mut">(${days} hari lagi)</span>` : ''}</div></div></div></div>
  <h2>Perpanjang / ganti paket</h2>${plans.length ? '' : html`<p class="mut">Belum ada paket berbayar yang dijual. Hubungi developer.</p>`}<div class="grid g3">${plans.map((p) => html`<form class="card plan" method="post" action="/app/langganan/${p.id}" data-confirm="Buat tagihan ${p.name}?">${csrf(c)}<h3>${p.name}</h3><div class="price">${rupiah(p.price)}</div><div class="mut">${p.duration_days} hari</div><p>${p.description || ''}</p><button class="btn pri">Bayar via QRIS</button></form>`)}</div>
  <div class="card scroll"><h2>Riwayat pesanan</h2><table><tr><th>Kode</th><th>Tanggal</th><th class="r">Total</th><th>Status</th><th></th></tr>
   ${orders.map((o) => html`<tr><td>${o.code}</td><td>${fmtDateTime(o.created_at)}</td><td class="r">${rupiah(o.total)}</td><td>${statusBadge(o.status)}</td><td>${o.status !== 'paid' ? html`<a class="btn sm" href="/bayar/${o.code}">Bayar / unggah bukti</a>` : ''}</td></tr>`)}
   ${orders.length ? '' : html`<tr><td colspan="5" class="mut">Belum ada pesanan.</td></tr>`}</table></div>`);
}

function passwordPage(c, reqs) {
  const pending = reqs.find((r) => r.status === 'pending');
  return page(c, 'Ganti password', html`
  <div class="head"><h1>Pengajuan ganti password</h1></div>
  <div class="alert info">Demi keamanan, perubahan password harus <b>disetujui developer</b>. Setelah pengajuan dikirim, password baru berlaku begitu developer menyetujuinya. Sebelum itu, gunakan password lama.</div>
  ${pending ? html`<div class="alert warn">Ada pengajuan yang menunggu persetujuan (${fmtDateTime(pending.created_at)}). Mengirim pengajuan baru akan menggantikannya.</div>` : ''}
  <form class="card" style="max-width:480px" method="post" action="/app/password">${csrf(c)}
   <div class="f"><label>Password saat ini</label><input type="password" name="current_password" required autocomplete="current-password"></div>
   <div class="f"><label>Password baru (min. 8 karakter)</label><input type="password" name="password" required minlength="8" autocomplete="new-password"></div>
   <div class="f"><label>Ulangi password baru</label><input type="password" name="password2" required minlength="8" autocomplete="new-password"></div>
   <button class="btn pri">Kirim pengajuan</button></form>
  <div class="card scroll"><h2>Riwayat pengajuan</h2><table><tr><th>Tanggal</th><th>Status</th></tr>${reqs.map((r) => html`<tr><td>${fmtDateTime(r.created_at)}</td><td>${statusBadge(r.status)}</td></tr>`)}${reqs.length ? '' : html`<tr><td colspan="2" class="mut">Belum ada pengajuan.</td></tr>`}</table></div>`);
}
module.exports = { reports, settings, accounts, accountForm, subscription, passwordPage };
