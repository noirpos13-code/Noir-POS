(function () {
  var data = JSON.parse(document.getElementById('pdata').textContent);
  var P = data.products, byId = {}; P.forEach(function (p) { byId[p.id] = p; });
  var cart = {}, cat = '', $ = function (id) { return document.getElementById(id); };
  function rp(n) { n = Math.round(n || 0); return (n < 0 ? '-Rp ' : 'Rp ') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

  function renderCats() {
    var box = $('cats'); box.innerHTML = '';
    var cats = Array.from(new Set(P.map(function (p) { return p.cat; }).filter(Boolean)));
    if (!cats.length) return;
    [''].concat(cats).forEach(function (c) {
      var a = el('a', cat === c ? 'on' : '', c || 'Semua'); a.href = '#';
      a.onclick = function (e) { e.preventDefault(); cat = c; renderCats(); renderProducts(); };
      box.appendChild(a);
    });
  }
  function renderProducts() {
    var q = $('q').value.trim().toLowerCase(), g = $('pgrid'); g.innerHTML = '';
    P.filter(function (p) { return (!cat || p.cat === cat) && (!q || (p.name + ' ' + p.sku + ' ' + (p.bc || '')).toLowerCase().indexOf(q) >= 0); }).forEach(function (p) {
      var b = el('button', 'pitem'); b.type = 'button'; if (p.stock <= 0) b.disabled = true;
      if (p.img) { var im = el('img'); im.loading = 'lazy'; im.src = '/media/product/' + p.id + '?v=' + p.img; im.alt = ''; b.appendChild(im); }
      else b.appendChild(el('div', 'noimg', p.name.charAt(0).toUpperCase()));
      b.appendChild(el('b', '', p.name)); b.appendChild(el('span', '', rp(p.price)));
      b.appendChild(el('small', '', 'Stok ' + p.stock + ' ' + p.unit));
      b.onclick = function () { add(p.id, 1); };
      g.appendChild(b);
    });
  }
  function add(id, n) {
    var p = byId[id], q = (cart[id] || 0) + n;
    if (q <= 0) { delete cart[id]; } else if (q > p.stock) { alert('Stok ' + p.name + ' hanya ' + p.stock + ' ' + p.unit); return; } else cart[id] = q;
    renderCart();
  }
  function calc() {
    var sub = 0; Object.keys(cart).forEach(function (id) { sub += byId[id].price * cart[id]; });
    var t = $('dtype').value, v = parseFloat($('dval').value) || 0, d = 0;
    if (t === 'percent') d = Math.round(sub * Math.min(Math.max(v, 0), 100) / 100); else if (t === 'amount') d = Math.min(Math.max(Math.round(v), 0), sub);
    return { sub: sub, disc: d, total: sub - d };
  }
  function renderCart() {
    var box = $('cart'); box.innerHTML = ''; var ids = Object.keys(cart);
    if (!ids.length) box.appendChild(el('p', 'mut', 'Klik produk untuk menambahkan.'));
    ids.forEach(function (id) {
      var p = byId[id], row = el('div', 'ci');
      var name = el('div'); name.appendChild(el('b', '', p.name)); name.appendChild(el('div', 'mut', rp(p.price) + ' / ' + p.unit)); row.appendChild(name);
      row.appendChild(el('b', '', rp(p.price * cart[id])));
      var qty = el('div', 'qty'), mi = el('button', '', '−'), pl = el('button', '', '+'), inp = el('input'); mi.type = pl.type = 'button';
      inp.type = 'number'; inp.min = 0; inp.value = cart[id];
      mi.onclick = function () { add(+id, -1); }; pl.onclick = function () { add(+id, 1); };
      inp.onchange = function () { var n = Math.max(0, parseInt(inp.value, 10) || 0); if (n > p.stock) { alert('Stok ' + p.name + ' hanya ' + p.stock); n = p.stock; } if (n) cart[id] = n; else delete cart[id]; renderCart(); };
      qty.appendChild(mi); qty.appendChild(inp); qty.appendChild(pl); row.appendChild(qty);
      var rm = el('button', 'btn sm', 'Hapus'); rm.type = 'button'; rm.onclick = function () { delete cart[id]; renderCart(); }; var w = el('div'); w.style.textAlign = 'right'; w.appendChild(rm); row.appendChild(w);
      box.appendChild(row);
    });
    totals();
  }
  function totals() {
    var c = calc(), cash = $('pm').value === 'tunai';
    $('subtotal').textContent = rp(c.sub); $('discount').textContent = '- ' + rp(c.disc); $('total').textContent = rp(c.total);
    $('paidbox').style.display = cash ? '' : 'none'; $('exact').style.display = cash ? '' : 'none';
    var paid = cash ? (parseFloat($('paid').value) || 0) : c.total;
    $('change').textContent = rp(Math.max(0, paid - c.total));
    $('pay').disabled = !c.sub || (cash && paid < c.total);
  }
  $('q').oninput = renderProducts;
  // Scan barcode (khusus pemilik & admin): cocokkan kode lalu tambahkan ke keranjang
  function byCode(code) { code = String(code).trim().toLowerCase(); return P.filter(function (p) { return p.bc && p.bc.toLowerCase() === code; })[0]; }
  function scanAdd(code) {
    var p = byCode(code);
    if (!p) { alert('Barcode ' + code + ' tidak ditemukan di produk.'); return; }
    if (p.stock <= 0) { alert('Stok ' + p.name + ' habis.'); return; }
    add(p.id, 1);
  }
  if (data.scan) {
    $('q').addEventListener('keydown', function (e) {   // pemindai USB/Bluetooth mengetik kode lalu Enter
      if (e.key !== 'Enter') return; e.preventDefault();
      var v = this.value.trim(), p = byCode(v); if (p) { scanAdd(v); this.value = ''; renderProducts(); }
    });
    var sb = $('posscan'); if (sb) sb.onclick = function () { KScan.open(function (code) { scanAdd(code); }); };
  }
  $('dtype').onchange = function () { $('dval').disabled = this.value === 'none'; if (this.value === 'none') $('dval').value = 0; totals(); };
  $('dval').oninput = totals; $('paid').oninput = totals; $('pm').onchange = totals;
  $('exact').onclick = function () { $('paid').value = calc().total; totals(); };
  $('clear').onclick = function () { cart = {}; $('paid').value = ''; renderCart(); };
  $('pay').onclick = function () {
    var btn = this, err = $('err'); err.style.display = 'none'; btn.disabled = true; btn.textContent = 'Memproses…';
    var body = {
      items: Object.keys(cart).map(function (id) { return { id: +id, qty: cart[id] }; }),
      discount_type: $('dtype').value, discount_value: parseFloat($('dval').value) || 0,
      payment_method: $('pm').value, paid: parseFloat($('paid').value) || 0, customer_name: $('cust').value
    };
    fetch(data.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name=csrf]').content }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (x.ok && x.j.url) { window.location.href = x.j.url; return; }
        err.textContent = x.j.message || 'Gagal menyimpan transaksi.'; err.style.display = 'block'; btn.textContent = 'Bayar & Cetak Faktur'; totals();
      })
      .catch(function () { err.textContent = 'Koneksi bermasalah. Coba lagi.'; err.style.display = 'block'; btn.textContent = 'Bayar & Cetak Faktur'; totals(); });
  };
  renderCats(); renderProducts(); renderCart();
})();
