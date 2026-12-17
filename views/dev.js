const { html, raw } = require('../lib/html');
const U = require('../lib/util');
const { rupiah, fmtDateTime, fmtDate } = U;
const { page, csrf, statusBadge, pager } = require('./layout');
const { isExpired } = require('../lib/guards');

function resultBox(r) {
  if (!r) return '';
  const waLink = r.phone ? `https://wa.me/${U.normalizePhone(r.phone)}?text=${encodeURIComponent(r.message)}` : null;
  const mailto = r.email ? `mailto:${r.email}?subject=${encodeURIComponent(r.subject)}&body=${encodeURIComponent(r.message)}` : null;
  return html`<div class="card" style="border-color:var(--ok)"><h2>✓ ${r.title}</h2>
   <p>Pesan untuk pelanggan (${r.email ? 'email ' + r.email : ''}${r.phone ? ' · WA ' + r.phone : ''}):</p><div class="pre" id="msg">${r.message}</div>
   <p style="margin-top:10px">Status kirim otomatis: Email <span class="badge ${r.sent.email ? 'ok' : 'warn'}">${r.sent.email ? 'terkirim' : 'tidak terkirim'}</span>
    WhatsApp <span class="badge ${r.sent.whatsapp ? 'ok' : 'warn'}">${r.sent.whatsapp ? 'terkirim' : 'tidak terkirim'}</span></p>
   ${r.sent.errors && r.sent.errors.length ? html`<div class="alert warn">${r.sent.errors.map((e) => html`<div>${e}</div>`)}</div>` : ''}
   <p><button type="button" class="btn sm" data-copy="#msg">Salin pesan</button>
   ${waLink ? html`<a class="btn sm ok" target="_blank" rel="noopener" href="${waLink}">Kirim manual via WhatsApp</a>` : ''}
   ${mailto ? html`<a class="btn sm" href="${mailto}">Kirim manual via email</a>` : ''}</p>
   <p class="hint">Kata sandi hanya ditampilkan sekali di halaman ini. Simpan/kirimkan sekarang.</p></div>`;
}

function dashboard(c, d) {
  return page(c, 'Dashboard Developer', html`
  <div class="head"><h1>Dashboard Developer</h1></div>
  <div class="grid g4">
   <div class="stat"><span>Toko aktif</span><b>${d.active}</b></div><div class="stat"><span>Toko berakhir / nonaktif</span><b>${d.expired}</b></div>
   <div class="stat"><span>Pesanan perlu verifikasi</span><b>${d.review}</b></div><div class="stat"><span>Pengajuan password</span><b>${d.pw}</b></div>
   <div class="stat"><span>Pendapatan bulan ini</span><b>${rupiah(d.month)}</b></div><div class="stat"><span>Total pendapatan</span><b>${rupiah(d.all)}</b></div></div>
  <div class="card scroll" style="margin-top:16px"><h2>Pesanan terbaru</h2><table><tr><th>Kode</th><th>Tanggal</th><th>Toko</th><th class="r">Total</th><th>Status</th><th></th></tr>
   ${d.orders.map((o) => html`<tr><td>${o.code}</td><td>${fmtDateTime(o.created_at)}</td><td>${o.store_name}</td><td class="r">${rupiah(o.total)}</td><td>${statusBadge(o.status)}</td><td><a class="btn sm" href="/dev/pesanan/${o.id}">Detail</a></td></tr>`)}
   ${d.orders.length ? '' : html`<tr><td colspan="6" class="mut">Belum ada pesanan.</td></tr>`}</table></div>`);
}

const KIND = { paid: ['', 'Berbayar'], free: ['ok', 'Gratis'], demo: ['warn', 'Demo'] };
const dur = (p) => (p.lifetime ? 'Seumur hidup' : p.duration_days + ' hari');
function plans(c, rows, freeAuto) {
  return page(c, 'Paket', html`
  <div class="head"><h1>Paket langganan</h1><a class="btn pri" href="/dev/paket/baru">+ Tambah paket</a></div>
  <form class="card row" method="post" action="/dev/paket/pengaturan">${csrf(c)}<div><label>Pendaftaran paket gratis / demo dari halaman depan</label>
   <select name="free_auto"><option value="1" ${freeAuto ? 'selected' : ''}>Otomatis — akun langsung dibuat</option><option value="0" ${freeAuto ? '' : 'selected'}>Perlu persetujuan developer (lewat menu Pesanan)</option></select></div>
   <div style="flex:0 0 auto;align-self:flex-end"><button class="btn">Simpan</button></div></form>
  <div class="card scroll"><table><tr><th>Nama</th><th>Jenis</th><th class="r">Durasi</th><th class="r">Harga</th><th class="r">Maks. admin</th><th class="r">Maks. kasir</th><th class="r">Maks. produk</th><th>Status</th><th></th></tr>
   ${rows.map((p) => html`<tr><td><b>${p.name}</b><div class="mut" style="font-size:12px">${p.description || ''}</div></td><td><span class="badge ${KIND[p.kind || 'paid'][0]}">${KIND[p.kind || 'paid'][1]}</span></td><td class="r">${dur(p)}</td><td class="r">${p.price ? rupiah(p.price) : 'Gratis'}</td>
    <td class="r">${p.max_admins || '∞'}</td><td class="r">${p.max_cashiers || '∞'}</td><td class="r">${p.max_products || '∞'}</td>
    <td><span class="badge ${p.is_active ? 'ok' : 'bad'}">${p.is_active ? 'Dijual' : 'Nonaktif'}</span></td>
    <td class="r" style="white-space:nowrap"><a class="btn sm" href="/dev/paket/${p.id}/edit">Edit</a> <form method="post" action="/dev/paket/${p.id}/hapus" style="display:inline" data-confirm="Hapus paket ${p.name}? Jika sudah dipakai pesanan, paket hanya dinonaktifkan.">${csrf(c)}<button class="btn sm bad">Hapus</button></form></td></tr>`)}
   ${rows.length ? '' : html`<tr><td colspan="9" class="mut">Belum ada paket.</td></tr>`}</table></div>`);
}
function planForm(c, p, old = {}) {
  const edit = !!p, v = (k, d = '') => (old[k] !== undefined ? old[k] : p ? p[k] ?? d : d);
  const kind = old.kind || (p && p.kind) || 'paid', life = old.duration_mode ? old.duration_mode === 'lifetime' : !!(p && p.lifetime);
  const demoDays = String(old.demo_days || (p && p.kind === 'demo' ? p.duration_days : 3));
  return page(c, edit ? 'Edit paket' : 'Paket baru', html`
  <div class="head"><h1>${edit ? 'Edit paket' : 'Paket baru'}</h1><a class="btn" href="/dev/paket">← Kembali</a></div>
  <form class="card" id="planform" style="max-width:640px" method="post" action="${edit ? '/dev/paket/' + p.id : '/dev/paket'}">${csrf(c)}
   <div class="f"><label>Jenis paket</label><div class="seg">
    <label><input type="radio" name="kind" value="paid" ${kind === 'paid' ? 'checked' : ''}><span>Berbayar</span></label>
    <label><input type="radio" name="kind" value="free" ${kind === 'free' ? 'checked' : ''}><span>Gratis</span></label>
    <label><input type="radio" name="kind" value="demo" ${kind === 'demo' ? 'checked' : ''}><span>Demo gratis (3 / 7 hari)</span></label></div></div>
   <div class="f"><label>Nama paket *</label><input name="name" required maxlength="80" placeholder="mis. Langganan 3 Bulan / Gratis Selamanya" value="${v('name')}"></div>
   <div class="f"><label>Deskripsi</label><input name="description" maxlength="200" value="${v('description')}"></div>
   <div data-kind="demo"><div class="f"><label>Durasi demo</label><select name="demo_days"><option value="3" ${demoDays === '3' ? 'selected' : ''}>3 hari</option><option value="7" ${demoDays === '7' ? 'selected' : ''}>7 hari</option></select></div></div>
   <div data-kind="free"><div class="f"><label>Durasi paket gratis</label><div class="seg"><label><input type="radio" name="duration_mode" value="lifetime" ${life ? 'checked' : ''}><span>Seumur hidup</span></label><label><input type="radio" name="duration_mode" value="days" ${life ? '' : 'checked'}><span>Durasi tertentu (hari)</span></label></div></div></div>
   <div class="row"><div class="f" data-kind="paid free" id="daysbox"><label>Durasi (hari) *</label><input type="number" name="duration_days" min="1" max="3650" value="${v('duration_days', 30) || 30}"><div class="hint">30 = 1 bulan, 365 = 1 tahun, atau angka bebas.</div></div>
    <div class="f" data-kind="paid"><label>Harga (Rp) *</label><input type="number" name="price" min="1000" step="1" value="${v('price', 100000) || 100000}"></div></div>
   <div class="row"><div class="f"><label>Maks. akun admin</label><input type="number" name="max_admins" min="0" value="${v('max_admins', 2)}"><div class="hint">0 = tanpa batas.</div></div>
    <div class="f"><label>Maks. akun kasir</label><input type="number" name="max_cashiers" min="0" value="${v('max_cashiers', 3)}"><div class="hint">0 = tanpa batas.</div></div>
    <div class="f"><label>Maks. produk</label><input type="number" name="max_products" min="0" value="${v('max_products', 0)}"><div class="hint">0 = tanpa batas.</div></div></div>
   <div class="f"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="is_active" value="1" ${(old.name !== undefined ? old.is_active : p ? p.is_active : 1) ? 'checked' : ''}> Tampil / dijual di halaman depan</label></div>
   <button class="btn pri">Simpan</button></form>`,
  { scripts: raw('<script src="/static/plan.js?v=1"></script>') });
}

const TABS = [['', 'Semua'], ['review', 'Perlu verifikasi'], ['pending', 'Menunggu bayar'], ['paid', 'Lunas'], ['rejected', 'Ditolak']];
function orders(c, rows, total, pg, per, status) {
  return page(c, 'Pesanan', html`
  <div class="head"><h1>Pesanan &amp; pembayaran</h1></div>
  <div class="tabs">${TABS.map((t) => html`<a class="${status === t[0] ? 'on' : ''}" href="/dev/pesanan${t[0] ? '?status=' + t[0] : ''}">${t[1]}</a>`)}</div>
  <div class="card scroll"><table><tr><th>Kode</th><th>Tanggal</th><th>Pelanggan</th><th>Paket</th><th class="r">Total</th><th>Status</th><th></th></tr>
   ${rows.map((o) => html`<tr><td>${o.code}<div class="mut" style="font-size:12px">${o.type === 'renew' ? 'Perpanjangan' : 'Pelanggan baru'}</div></td><td>${fmtDateTime(o.created_at)}</td>
    <td><b>${o.store_name}</b><div class="mut" style="font-size:12px">${o.customer_name} · ${o.phone}</div></td><td>${o.plan_name || '-'}</td><td class="r"><b>${rupiah(o.total)}</b></td><td>${statusBadge(o.status)}</td><td><a class="btn sm" href="/dev/pesanan/${o.id}">Buka</a></td></tr>`)}
   ${rows.length ? '' : html`<tr><td colspan="7" class="mut">Tidak ada pesanan.</td></tr>`}</table>${pager(c, total, per, pg)}</div>`);
}
function orderShow(c, o, result) {
  return page(c, 'Pesanan ' + o.code, html`
  <div class="head"><h1>Pesanan ${o.code}</h1>${statusBadge(o.status)}</div>${resultBox(result)}
  <div class="grid g2"><div class="card"><h3>Detail</h3>
   <div class="sum"><span>Jenis</span><b>${o.type === 'renew' ? 'Perpanjangan' : 'Pelanggan baru'}</b></div><div class="sum"><span>Toko</span><b>${o.store_name}</b></div>
   <div class="sum"><span>Pemilik</span><b>${o.customer_name}</b></div><div class="sum"><span>Email</span><b>${o.email}</b></div><div class="sum"><span>HP / WA</span><b>${o.phone}</b></div>
   <div class="sum"><span>Paket</span><b>${o.plan_name || '-'} (${o.lifetime ? 'seumur hidup' : (o.duration_days || '-') + ' hari'})</b></div><div class="sum"><span>Harga</span><span>${rupiah(o.price)}</span></div><div class="sum"><span>Kode unik</span><span>${rupiah(o.unique_code)}</span></div>
   <div class="sum big"><span>Total yang harus masuk</span><b>${rupiah(o.total)}</b></div>${o.pay_method ? html`<div class="sum"><span>Metode bayar</span><b>${o.pay_method === 'transfer' ? 'Transfer bank' : 'QRIS'}</b></div>${o.pay_detail && o.pay_method === 'transfer' ? html`<div class="sum"><span>Ke rekening</span><span style="text-align:right">${o.pay_detail}</span></div>` : ''}` : ''}<div class="sum"><span>Dibuat</span><span>${fmtDateTime(o.created_at)}</span></div>
   ${o.paid_at ? html`<div class="sum"><span>Disetujui</span><span>${fmtDateTime(o.paid_at)}</span></div>` : ''}${o.note ? html`<div class="sum"><span>Catatan</span><span>${o.note}</span></div>` : ''}
   ${o.store_id ? html`<p><a href="/dev/pelanggan/${o.store_id}">Lihat toko pelanggan →</a></p>` : ''}</div>
   <div class="card"><h3>Bukti pembayaran</h3>${o.proof_mime ? html`<a href="/dev/pesanan/${o.id}/bukti" target="_blank"><img src="/dev/pesanan/${o.id}/bukti" style="max-width:100%;max-height:420px;border-radius:8px;border:1px solid var(--line)" alt="Bukti"></a>` : html`<p class="mut">Belum ada bukti yang diunggah.</p>`}</div></div>
  ${o.status !== 'paid' ? html`<div class="card"><h3>Verifikasi</h3><p class="mut">${o.total === 0 ? 'Paket gratis/demo: tidak ada pembayaran. Setujui untuk membuat akun.' : html`Cocokkan nominal <b>${rupiah(o.total)}</b> dengan mutasi QRIS / rekening Anda, lalu setujui.`} Akun toko dibuat otomatis dan dikirim ke WhatsApp/email pelanggan.</p>
    <div class="row"><form method="post" action="/dev/pesanan/${o.id}/setujui" data-confirm="Setujui pembayaran dan aktifkan akun?" style="flex:0 0 auto">${csrf(c)}<button class="btn ok">✓ Setujui &amp; aktifkan akun</button></form>
    <form method="post" action="/dev/pesanan/${o.id}/tolak" style="display:flex;gap:8px;flex:1">${csrf(c)}<input name="note" placeholder="Alasan penolakan (opsional)" maxlength="150"><button class="btn bad">Tolak</button></form></div></div>`
   : o.type === 'new' && o.store_id ? html`<div class="card"><h3>Kirim ulang akun</h3><p class="mut">Membuat password baru untuk pemilik toko lalu mengirimkannya lagi.</p><form method="post" action="/dev/pesanan/${o.id}/kirim-ulang" data-confirm="Buat password baru dan kirim ulang?">${csrf(c)}<button class="btn">Reset &amp; kirim ulang akun</button></form></div>` : ''}`);
}

function customers(c, rows) {
  return page(c, 'Pelanggan', html`
  <div class="head"><h1>Pelanggan (toko)</h1><a class="btn pri" href="/dev/pelanggan/baru">+ Tambah pelanggan manual</a></div>
  <div class="card scroll"><table><tr><th>Toko</th><th>Pemilik</th><th>Paket</th><th>Berlaku sampai</th><th>Status</th><th></th></tr>
   ${rows.map((s) => { const exp = isExpired(s); return html`<tr><td><b>${s.name}</b><div class="mut" style="font-size:12px">${s.admins || 0} admin · ${s.cashiers} kasir</div></td><td>${s.owner_name || '-'}<div class="mut" style="font-size:12px">${s.owner_email || ''}</div></td><td>${s.plan_name || '-'}${s.plan_kind && s.plan_kind !== 'paid' ? html` <span class="badge ${KIND[s.plan_kind][0]}">${KIND[s.plan_kind][1]}</span>` : ''}</td><td>${s.expires_at ? fmtDate(s.expires_at) : 'Seumur hidup'}</td>
    <td><span class="badge ${!s.is_active ? 'bad' : exp ? 'warn' : 'ok'}">${!s.is_active ? 'Nonaktif' : exp ? 'Berakhir' : 'Aktif'}</span></td><td class="r"><a class="btn sm" href="/dev/pelanggan/${s.id}">Kelola</a></td></tr>`; })}
   ${rows.length ? '' : html`<tr><td colspan="6" class="mut">Belum ada pelanggan.</td></tr>`}</table></div>`);
}
function customerForm(c, plans, old = {}) {
  return page(c, 'Tambah pelanggan', html`
  <div class="head"><h1>Tambah pelanggan manual</h1><a class="btn" href="/dev/pelanggan">← Kembali</a></div>
  <form class="card" style="max-width:600px" method="post" action="/dev/pelanggan">${csrf(c)}
   <div class="f"><label>Nama toko *</label><input name="store_name" required maxlength="100" value="${old.store_name || ''}"></div>
   <div class="f"><label>Nama pemilik *</label><input name="customer_name" required maxlength="100" value="${old.customer_name || ''}"></div>
   <div class="row"><div class="f"><label>Email *</label><input type="email" name="email" required value="${old.email || ''}"></div><div class="f"><label>HP / WhatsApp *</label><input name="phone" required value="${old.phone || ''}"></div></div>
   <div class="row"><div class="f"><label>Paket *</label><select name="plan_id">${plans.map((p) => html`<option value="${p.id}" ${String(old.plan_id) === String(p.id) ? 'selected' : ''}>${p.name} — ${p.price ? rupiah(p.price) : 'Gratis'}${p.lifetime ? ' (seumur hidup)' : ''}</option>`)}</select></div>
    <div class="f"><label>Nominal dibayar (Rp)</label><input type="number" name="paid" min="0" placeholder="kosong = harga paket" value="${old.paid || ''}"><div class="hint">Isi 0 untuk akun percobaan/gratis.</div></div></div>
   <button class="btn pri">Buat akun &amp; kirim ke pelanggan</button></form>`);
}
function customerShow(c, s, users, orders, plans, result) {
  const exp = isExpired(s);
  return page(c, s.name, html`
  <div class="head"><h1>${s.name}</h1><span class="badge ${!s.is_active ? 'bad' : exp ? 'warn' : 'ok'}">${!s.is_active ? 'Nonaktif' : exp ? 'Berakhir' : 'Aktif'}</span></div>${resultBox(result)}
  <div class="grid g2"><div class="card"><h3>Langganan</h3><div class="sum"><span>Paket</span><b>${s.plan_name || '-'}</b></div><div class="sum"><span>Berlaku sampai</span><b>${s.expires_at ? fmtDate(s.expires_at) : 'Seumur hidup'}</b></div><div class="sum"><span>Dibuat</span><span>${fmtDate(s.created_at)}</span></div>
    <form method="post" action="/dev/pelanggan/${s.id}/perpanjang" class="row" style="margin-top:10px">${csrf(c)}<select name="plan_id">${plans.map((p) => html`<option value="${p.id}">${p.name} (${p.lifetime ? 'seumur hidup' : '+' + p.duration_days + ' hari'})</option>`)}</select><button class="btn ok" style="flex:0 0 auto" data-x>Perpanjang manual</button></form>
    <form method="post" action="/dev/pelanggan/${s.id}/status" style="margin-top:10px" data-confirm="${s.is_active ? 'Nonaktifkan toko ini? Pelanggan tidak bisa memakai aplikasi.' : 'Aktifkan kembali toko ini?'}">${csrf(c)}<button class="btn ${s.is_active ? 'bad' : 'pri'}">${s.is_active ? 'Nonaktifkan toko' : 'Aktifkan toko'}</button></form></div>
   <div class="card scroll"><h3>Akun</h3><table><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Status</th></tr>${users.map((u) => html`<tr><td>${u.name}</td><td>${u.email}</td><td>${u.role === 'owner' ? 'Pemilik' : u.role === 'admin' ? 'Admin' : 'Kasir'}</td><td><span class="badge ${u.is_active ? 'ok' : 'bad'}">${u.is_active ? 'Aktif' : 'Nonaktif'}</span></td></tr>`)}</table></div></div>
  <div class="card scroll"><h3>Riwayat pesanan</h3><table><tr><th>Kode</th><th>Tanggal</th><th class="r">Total</th><th>Status</th><th></th></tr>${orders.map((o) => html`<tr><td>${o.code}</td><td>${fmtDateTime(o.created_at)}</td><td class="r">${rupiah(o.total)}</td><td>${statusBadge(o.status)}</td><td><a class="btn sm" href="/dev/pesanan/${o.id}">Buka</a></td></tr>`)}</table></div>`);
}

function passwords(c, rows) {
  return page(c, 'Permintaan password', html`
  <div class="head"><h1>Permintaan ganti password</h1></div>
  <p class="mut">Pelanggan tidak bisa mengganti password sendiri. Setiap pengajuan harus Anda setujui; password baru yang mereka pilih berlaku setelah disetujui.</p>
  <div class="card scroll"><table><tr><th>Tanggal</th><th>Akun</th><th>Toko</th><th>Status</th><th></th></tr>
   ${rows.map((r) => html`<tr><td>${fmtDateTime(r.created_at)}</td><td><b>${r.name}</b><div class="mut" style="font-size:12px">${r.email} · ${r.role === 'owner' ? 'Pemilik' : 'Kasir'}</div></td><td>${r.store_name || '-'}</td><td>${statusBadge(r.status)}</td>
    <td class="r">${r.status === 'pending' ? html`<form method="post" action="/dev/password/${r.id}/setujui" style="display:inline">${csrf(c)}<button class="btn sm ok">Setujui</button></form> <form method="post" action="/dev/password/${r.id}/tolak" style="display:inline">${csrf(c)}<button class="btn sm bad">Tolak</button></form>` : ''}</td></tr>`)}
   ${rows.length ? '' : html`<tr><td colspan="5" class="mut">Belum ada pengajuan.</td></tr>`}</table></div>`);
}

function devSettings(c, support, me, old = {}) {
  return page(c, 'Pengaturan developer', html`
  <div class="head"><h1>Pengaturan</h1></div>
  <div class="grid g2"><form class="card" method="post" action="/dev/pengaturan">${csrf(c)}<h2>Kontak bantuan</h2>
    <div class="f"><label>Nomor WhatsApp bantuan (tampil di halaman depan)</label><input name="support_phone" maxlength="20" value="${support}"></div>
    <p class="hint">QRIS, rekening bank, dan catatan pembayaran diatur di menu <a href="/dev/pembayaran">Pembayaran</a>.</p><button class="btn pri">Simpan</button></form>
   <div><form class="card" method="post" action="/dev/pengaturan/profil">${csrf(c)}<h2>Profil developer</h2>
     <div class="f"><label>Nama</label><input name="name" required maxlength="100" value="${old.name !== undefined ? old.name : me.name}"></div>
     <div class="f"><label>Email login</label><input type="email" name="email" required value="${old.email !== undefined ? old.email : me.email}"></div><button class="btn pri">Simpan profil</button></form>
    <form class="card" method="post" action="/dev/pengaturan/password">${csrf(c)}<h2>Ganti password developer</h2>
     <div class="f"><label>Password saat ini</label><input type="password" name="current_password" required></div>
     <div class="f"><label>Password baru (min. 8 karakter)</label><input type="password" name="password" required minlength="8"></div>
     <div class="f"><label>Ulangi password baru</label><input type="password" name="password2" required minlength="8"></div><button class="btn pri">Ganti password</button></form></div></div>`);
}

function payments(c, cfg, banks, note, BK, old = {}) {
  return page(c, 'Pembayaran', html`
  <div class="head"><h1>Pembayaran pelanggan</h1></div>
  <form class="card" method="post" action="/dev/pembayaran/metode">${csrf(c)}<h2>Metode yang ditawarkan ke pelanggan</h2>
   <div class="seg"><label><input type="checkbox" name="pay_qris" value="1" ${cfg.qrisOn ? 'checked' : ''}><span>QRIS</span></label><label><input type="checkbox" name="pay_transfer" value="1" ${cfg.transferOn ? 'checked' : ''}><span>Transfer bank</span></label></div>
   <p class="hint">Jika dua-duanya aktif, pelanggan memilih salah satu di halaman bayar. QRIS tampil bila gambar QRIS sudah diunggah; transfer tampil bila ada rekening aktif.</p><button class="btn pri">Simpan metode</button></form>
  <div class="grid g2"><form class="card" method="post" action="/dev/pembayaran/qris">${csrf(c)}<input type="hidden" name="qris" id="qris"><h2>QRIS</h2>
    <div class="f"><label>Gambar QRIS Anda</label>${cfg.hasQris ? html`<img class="qris" src="/media/qris?t=${Date.now()}" alt="QRIS" style="margin-bottom:8px;display:block">` : html`<div class="alert warn">QRIS belum diunggah.</div>`}
     <input type="file" accept="image/*" data-img data-target="#qris" data-preview="#qp" data-max="900" data-png="1"><img id="qp" class="qris" style="display:none;margin-top:8px" alt=""></div>
    <div class="f"><label>Catatan pembayaran (tampil di halaman bayar)</label><textarea name="payment_note" rows="3" maxlength="400" placeholder="mis. a.n. Toko Saya. Bayar sesuai nominal sampai digit terakhir.">${note}</textarea></div><button class="btn pri">Simpan QRIS</button></form>
   <form class="card" method="post" action="/dev/pembayaran/bank">${csrf(c)}<h2>Tambah rekening transfer</h2>
    <div class="f"><label>Bank / dompet digital</label><select name="bank" id="bankSel"><optgroup label="Bank">${BK.BANKS.map((b) => html`<option ${old.bank === b ? 'selected' : ''}>${b}</option>`)}</optgroup>
     <optgroup label="Dompet digital">${BK.EWALLETS.map((b) => html`<option ${old.bank === b ? 'selected' : ''}>${b}</option>`)}</optgroup><option value="_lain" ${old.bank === '_lain' ? 'selected' : ''}>Lainnya (ketik sendiri)…</option></select></div>
    <div class="f" id="bankOther" style="display:none"><label>Nama bank lainnya</label><input name="bank_other" maxlength="60" value="${old.bank_other || ''}"></div>
    <div class="row"><div class="f"><label>Nomor rekening</label><input name="account_no" inputmode="numeric" maxlength="30" required value="${old.account_no || ''}"></div><div class="f"><label>Atas nama</label><input name="account_name" maxlength="100" required value="${old.account_name || ''}"></div></div>
    <button class="btn pri">Tambah rekening</button></form></div>
  <div class="card scroll"><h2>Rekening terdaftar</h2><table><tr><th>Bank</th><th>No. rekening</th><th>Atas nama</th><th>Status</th><th></th></tr>
   ${banks.map((b) => html`<tr><td><b>${b.bank}</b></td><td class="mono">${b.account_no}</td><td>${b.account_name}</td><td><span class="badge ${b.is_active ? 'ok' : 'bad'}">${b.is_active ? 'Tampil' : 'Disembunyikan'}</span></td>
    <td class="r" style="white-space:nowrap"><form method="post" action="/dev/pembayaran/bank/${b.id}/status" style="display:inline">${csrf(c)}<button class="btn sm">${b.is_active ? 'Sembunyikan' : 'Tampilkan'}</button></form>
     <form method="post" action="/dev/pembayaran/bank/${b.id}/hapus" style="display:inline" data-confirm="Hapus rekening ${b.bank} ${b.account_no}?">${csrf(c)}<button class="btn sm bad">Hapus</button></form></td></tr>`)}
   ${banks.length ? '' : html`<tr><td colspan="5" class="mut">Belum ada rekening.</td></tr>`}</table></div>`,
  { scripts: raw('<script>(function(){var s=document.getElementById("bankSel"),o=document.getElementById("bankOther");function f(){o.style.display=s.value==="_lain"?"":"none"}s.onchange=f;f()})()</script>') });
}

const ago = (ms, now) => { if (!ms) return 'belum pernah'; const m = Math.floor((now - ms) / 60000); return m < 1 ? 'baru saja' : m < 60 ? m + ' menit lalu' : m < 1440 ? Math.floor(m / 60) + ' jam lalu' : Math.floor(m / 1440) + ' hari lalu'; };
function monitoring(c, rows, st, f, q, now) {
  const tabs = [['active', 'Aktif'], ['online', 'Online sekarang'], ['expiring', 'Segera berakhir'], ['expired', 'Berakhir / nonaktif'], ['all', 'Semua']];
  return page(c, 'Monitoring', html`
  <div class="head"><h1>Monitoring pelanggan</h1><span class="mut">Diperbarui otomatis tiap 60 detik · online = aktif ≤ 5 menit terakhir</span></div>
  <div class="grid g4"><div class="stat"><span>Pelanggan aktif</span><b>${st.active}</b></div><div class="stat"><span>Online sekarang</span><b>${st.online}</b></div>
   <div class="stat"><span>Bertransaksi hari ini</span><b>${st.today}</b></div><div class="stat"><span>Berakhir ≤ 7 hari</span><b>${st.expiring}</b></div>
   <div class="stat"><span>Akun demo / gratis aktif</span><b>${st.trial}</b></div><div class="stat"><span>Berakhir / nonaktif</span><b>${st.expired}</b></div></div>
  <div class="tabs" style="margin-top:16px">${tabs.map((t) => html`<a class="${f === t[0] ? 'on' : ''}" href="/dev/monitoring?f=${t[0]}${q ? '&q=' + encodeURIComponent(q) : ''}">${t[1]}</a>`)}</div>
  <form class="card row" method="get"><input type="hidden" name="f" value="${f}"><div><input name="q" placeholder="Cari nama toko / pemilik" value="${q}"></div><div style="flex:0 0 auto"><button class="btn">Cari</button></div></form>
  <div class="card scroll"><table><tr><th>Toko</th><th>Paket</th><th class="r">Sisa</th><th>Online</th><th>Terakhir aktif</th><th class="r">Transaksi hari ini</th><th class="r">Omzet bulan ini</th><th class="r">Produk</th><th class="r">Akun</th><th></th></tr>
   ${rows.map((r) => { const live = r.is_active && (!r.expires_at || r.expires_at >= now); const left = r.expires_at ? Math.ceil((r.expires_at - now) / 86400000) : null;
     return html`<tr><td><b>${r.name}</b><div class="mut" style="font-size:12px">${r.owner_name || '-'}${r.owner_phone ? ' · ' + r.owner_phone : ''}</div></td>
      <td>${r.plan_name || '-'}${r.plan_kind && r.plan_kind !== 'paid' ? html` <span class="badge ${KIND[r.plan_kind][0]}">${KIND[r.plan_kind][1]}</span>` : ''}</td>
      <td class="r">${!r.is_active ? html`<span class="badge bad">Nonaktif</span>` : left === null ? 'Seumur hidup' : left <= 0 ? html`<span class="badge bad">Berakhir</span>` : html`<span class="badge ${left <= 7 ? 'warn' : 'ok'}">${left} hari</span>`}</td>
      <td>${r.online_n > 0 ? html`<span class="badge ok">● ${r.online_n} online</span>` : html`<span class="mut">offline</span>`}</td><td>${ago(r.last_seen, now)}</td>
      <td class="r">${r.sales_today}</td><td class="r">${rupiah(r.rev_month)}</td><td class="r">${r.products_n}</td><td class="r">${r.users_n}</td><td class="r"><a class="btn sm" href="/dev/pelanggan/${r.id}">Kelola</a></td></tr>`; })}
   ${rows.length ? '' : html`<tr><td colspan="10" class="mut">Tidak ada pelanggan pada filter ini.</td></tr>`}</table></div>`,
  { head: raw('<meta http-equiv="refresh" content="60">') });
}

function profit(c, r, old = {}) {
  const max = Math.max(1, ...r.months.map((m) => Math.max(m.income, m.expense)));
  const cls = (n) => (n < 0 ? 'neg' : n > 0 ? 'pos-n' : '');
  return page(c, 'Keuntungan', html`
  <div class="head"><h1>Keuntungan developer</h1>
   <form method="get" class="row" style="flex:0 0 auto;gap:6px"><a class="btn" href="/dev/keuntungan?year=${r.year - 1}">←</a><input type="number" name="year" value="${r.year}" min="2000" max="2100" style="width:100px"><button class="btn">Lihat</button><a class="btn" href="/dev/keuntungan?year=${r.year + 1}">→</a></form></div>
  <p class="mut">Pendapatan = harga paket pesanan yang sudah lunas (kode unik tidak dihitung; paket gratis/demo = Rp 0). Keuntungan = pendapatan − biaya operasional yang Anda catat di bawah.</p>
  <h2>Sejak berjalan (seluruh waktu)</h2>
  <div class="grid g4"><div class="stat"><span>Total pendapatan</span><b>${rupiah(r.all.income)}</b></div><div class="stat"><span>Total biaya operasional</span><b>${rupiah(r.all.expense)}</b></div>
   <div class="stat"><span>Keuntungan bersih</span><b class="${cls(r.all.net)}">${rupiah(r.all.net)}</b></div><div class="stat"><span>Pendapatan hari ini / bulan ini</span><b style="font-size:16px">${rupiah(r.today)} / ${rupiah(r.month)}</b></div></div>
  <h2 style="margin-top:18px">Tahun ${r.year}</h2>
  <div class="grid g4"><div class="stat"><span>Pendapatan</span><b>${rupiah(r.income)}</b></div><div class="stat"><span>Biaya</span><b>${rupiah(r.expense)}</b></div>
   <div class="stat"><span>Keuntungan bersih</span><b class="${cls(r.net)}">${rupiah(r.net)}</b></div><div class="stat"><span>Pesanan lunas</span><b>${r.orders}</b><span> (${r.fresh} baru · ${r.renew} perpanjangan)</span></div></div>
  <div class="card scroll" style="margin-top:14px"><h2>Per bulan</h2><table><tr><th>Bulan</th><th class="r">Pesanan</th><th class="r">Pendapatan</th><th class="r">Biaya</th><th class="r">Keuntungan</th><th class="r">Akumulasi</th><th style="width:22%">Grafik</th></tr>
   ${r.months.map((m) => html`<tr><td>${m.label}</td><td class="r">${m.orders}</td><td class="r">${rupiah(m.income)}</td><td class="r">${rupiah(m.expense)}</td><td class="r"><b class="${cls(m.net)}">${rupiah(m.net)}</b></td><td class="r ${cls(m.cum)}">${rupiah(m.cum)}</td>
    <td><div class="hbar" title="pendapatan"><i style="width:${Math.round((m.income / max) * 100)}%"></i></div></td></tr>`)}</table></div>
  <div class="grid g2"><div class="card scroll"><h2>Pendapatan per paket</h2>${r.byPlan.length ? html`<table>${r.byPlan.map((x) => html`<tr><td>${x[0]}</td><td class="r">${rupiah(x[1])}</td></tr>`)}</table>` : html`<p class="mut">Belum ada data.</p>`}</div>
   <div class="card scroll"><h2>Pendapatan per metode bayar</h2>${r.byMethod.length ? html`<table>${r.byMethod.map((x) => html`<tr><td>${x[0]}</td><td class="r">${rupiah(x[1])}</td></tr>`)}</table>` : html`<p class="mut">Belum ada data.</p>`}
    <p class="hint">Akun gratis/demo yang pernah dibuat: ${r.freeAccounts}</p></div></div>
  <div class="card scroll"><h2>Biaya operasional ${r.year}</h2>
   <form method="post" action="/dev/keuntungan/biaya" class="row" style="align-items:flex-end;margin-bottom:10px">${csrf(c)}<div><label>Nama biaya</label><input name="name" required maxlength="100" placeholder="mis. Domain, WhatsApp gateway" value="${old.name || ''}"></div>
    <div><label>Nominal (Rp)</label><input type="number" name="amount" min="1" required value="${old.amount || ''}"></div><div><label>Tanggal</label><input type="date" name="date" value="${old.date || ''}"></div>
    <div><label>Catatan</label><input name="note" maxlength="150" value="${old.note || ''}"></div><div style="flex:0 0 auto"><button class="btn pri">+ Catat biaya</button></div></form>
   <table><tr><th>Tanggal</th><th>Biaya</th><th>Catatan</th><th class="r">Nominal</th><th></th></tr>
   ${r.expenses.map((e) => html`<tr><td>${fmtDate(e.spent_at)}</td><td>${e.name}</td><td>${e.note || ''}</td><td class="r">${rupiah(e.amount)}</td><td class="r"><form method="post" action="/dev/keuntungan/biaya/${e.id}/hapus" style="display:inline" data-confirm="Hapus biaya ini?">${csrf(c)}<button class="btn sm bad">Hapus</button></form></td></tr>`)}
   ${r.expenses.length ? '' : html`<tr><td colspan="5" class="mut">Belum ada biaya tercatat di tahun ini.</td></tr>`}</table></div>`);
}
module.exports = { dashboard, plans, planForm, orders, orderShow, customers, customerForm, customerShow, passwords, devSettings, payments, monitoring, profit };
