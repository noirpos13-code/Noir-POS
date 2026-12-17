const { html, raw, esc } = require('../lib/html');
const { rupiah } = require('../lib/util');

const VER = '1';
const BRAND = () => process.env.APP_NAME || 'KasirKu';

const csrf = (c) => raw(`<input type="hidden" name="_csrf" value="${esc(c.csrf)}">`);

function menuFor(c) {
  const r = c.user && c.user.role;
  const b = c.badges || {};
  if (r === 'developer') return [
    ['/dev', 'Dashboard'], ['/dev/monitoring', 'Monitoring'], ['/dev/keuntungan', 'Keuntungan'], ['/dev/paket', 'Paket'],
    ['/dev/pesanan', 'Pesanan', b.orders], ['/dev/pelanggan', 'Pelanggan'], ['/dev/pembayaran', 'Pembayaran'],
    ['/dev/password', 'Permintaan Password', b.passwords], ['/dev/pengaturan', 'Pengaturan'],
  ];
  if (r === 'owner') return [
    ['/app', 'Dashboard'], ['/app/kasir', 'Kasir'], ['/app/penjualan', 'Penjualan'], ['/app/produk', 'Produk'],
    ['/app/stok', 'Stok'], ['/app/opname', 'Stok Opname'], ['/app/laporan', 'Laporan'], ['/app/akun-admin', 'Akun Admin'], ['/app/akun-kasir', 'Akun Kasir'],
    ['/app/pengaturan', 'Toko'], ['/app/langganan', 'Langganan'], ['/app/password', 'Password'],
  ];
  if (r === 'admin') return [
    ['/app', 'Dashboard'], ['/app/kasir', 'Kasir'], ['/app/penjualan', 'Penjualan'], ['/app/produk', 'Produk'],
    ['/app/stok', 'Stok'], ['/app/opname', 'Stok Opname'],
  ];
  if (r === 'cashier') return [['/app', 'Dashboard'], ['/app/kasir', 'Kasir'], ['/app/penjualan', 'Penjualan'], ['/app/password', 'Password']];
  return [];
}
const ROLE_LABEL = { developer: 'Developer', owner: 'Pemilik', admin: 'Admin', cashier: 'Kasir' };

// Skrip kecil di <head>: terapkan tema tersimpan sebelum halaman tampil (hindari kedip).
const THEME_BOOT = raw(`<script>(function(){try{var t=localStorage.getItem('theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t)}catch(e){}})()</script>`);
const themeSwitch = () => raw(`<div class="theme" role="group" aria-label="Tema tampilan"><button type="button" data-theme-set="light" title="Tema cerah" aria-label="Tema cerah">☀</button><button type="button" data-theme-set="dark" title="Tema gelap" aria-label="Tema gelap">☾</button><button type="button" data-theme-set="auto" title="Ikuti perangkat" aria-label="Tema otomatis">Auto</button></div>`);

function page(c, title, body, opts = {}) {
  const flash = c.takeFlash();
  const items = menuFor(c);
  const active = items.filter((i) => c.path === i[0] || (i[0].length > 5 && c.path.startsWith(i[0] + '/'))).sort((a, b) => b[0].length - a[0].length)[0];
  let banner = '';
  if (c.user && c.store && c.user.role !== 'developer' && c.store.expires_at) {
    const days = Math.ceil((c.store.expires_at - Date.now()) / 86400000);
    if (days <= 0) banner = html`<div class="alert error">Langganan toko sudah berakhir. ${c.user.role === 'owner' ? html`<a href="/app/langganan">Perpanjang sekarang</a>` : 'Hubungi pemilik toko.'}</div>`;
    else if (days <= 7) banner = html`<div class="alert warn">Langganan berakhir dalam ${days} hari. ${c.user.role === 'owner' ? html`<a href="/app/langganan">Perpanjang</a>` : ''}</div>`;
  }
  const out = html`<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">${THEME_BOOT}
<title>${title} · ${c.store ? c.store.name : BRAND()}</title>
<meta name="csrf" content="${c.csrf}">
<link rel="stylesheet" href="/static/app.css?v=${VER}"><script src="/static/app.js?v=${VER}" defer></script>
${opts.head || ''}</head><body>
<header class="top"><div class="in">
  <a class="brand" href="${c.user ? (c.user.role === 'developer' ? '/dev' : '/app') : '/'}">${BRAND()}${c.store ? html`<small>${c.store.name}</small>` : ''}</a>
  <button type="button" class="burger" id="burger" aria-label="Menu" aria-expanded="false">☰</button>
  <nav class="menu" id="menu">${items.map((i) => html`<a href="${i[0]}" class="${active && active[0] === i[0] ? 'on' : ''}">${i[1]}${i[2] ? html`<span class="dot">${i[2]}</span>` : ''}</a>`)}</nav>
  <div class="who">${themeSwitch()}${c.user ? html`<span class="uname">${c.user.name} · ${ROLE_LABEL[c.user.role] || ''}</span>
    <form method="post" action="/logout">${csrf(c)}<button class="btn sm">Keluar</button></form>` : html`<a class="btn sm" href="/login">Masuk</a>`}</div>
</div></header>
<main class="wrap">${banner}${flash.map((f) => html`<div class="alert ${f.type}">${f.msg}</div>`)}${body}</main>
${opts.scripts || ''}</body></html>`;
  return out;
}

function errorPage(status, msg) {
  return html`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">${THEME_BOOT}<title>Error ${status}</title>
<link rel="stylesheet" href="/static/app.css?v=${VER}"></head><body><main class="wrap" style="max-width:520px;text-align:center;padding-top:70px">
<h1>${status}</h1><p>${msg}</p><p><a class="btn pri" href="/">Kembali ke beranda</a></p></main></body></html>`;
}

const statusBadge = (s) => {
  const m = { pending: ['warn', 'Menunggu pembayaran'], review: ['warn', 'Menunggu verifikasi'], paid: ['ok', 'Lunas'], rejected: ['bad', 'Ditolak'], approved: ['ok', 'Disetujui'] };
  const x = m[s] || ['', s];
  return html`<span class="badge ${x[0]}">${x[1]}</span>`;
};

function pager(c, total, per, pageNo, key = 'page') {
  const pages = Math.max(1, Math.ceil(total / per));
  if (pages <= 1) return '';
  const url = (p) => { const q = new URLSearchParams(c.query); q.set(key, p); return c.path + '?' + q.toString(); };
  return html`<div class="pager">${pageNo > 1 ? html`<a class="btn sm" href="${url(pageNo - 1)}">← Sebelumnya</a>` : ''}<span class="mut">Halaman ${pageNo} / ${pages}</span>${pageNo < pages ? html`<a class="btn sm" href="${url(pageNo + 1)}">Berikutnya →</a>` : ''}</div>`;
}

module.exports = { ROLE_LABEL, THEME_BOOT, page, errorPage, csrf, statusBadge, pager, rupiah, BRAND };
