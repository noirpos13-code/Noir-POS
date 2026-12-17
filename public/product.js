(function () {
  var cost = document.getElementById('cost'), margin = document.getElementById('margin'), sell = document.getElementById('sell'), up = document.getElementById('unitprofit');
  if (!cost) return;
  var driver = 'margin';
  function rp(n) { n = Math.round(n || 0); return (n < 0 ? '-Rp ' : 'Rp ') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function fromMargin() { var c = +cost.value || 0, m = +margin.value || 0; sell.value = Math.round(c * (1 + m / 100)); }
  function fromSell() { var c = +cost.value || 0, s = +sell.value || 0; margin.value = c > 0 ? Math.round(((s - c) / c) * 10000) / 100 : 0; }
  function show() { up.textContent = rp((+sell.value || 0) - (+cost.value || 0)); }
  margin.addEventListener('input', function () { driver = 'margin'; fromMargin(); show(); });
  sell.addEventListener('input', function () { driver = 'sell'; fromSell(); show(); });
  cost.addEventListener('input', function () { if (driver === 'margin') fromMargin(); else fromSell(); show(); });
  show();
})();

// Barcode: scan kamera / ketik manual / kosong. Cek duplikat ke server.
(function () {
  var inp = document.getElementById('barcode'), btn = document.getElementById('scanbtn'), msg = document.getElementById('bcmsg');
  if (!inp) return;
  var orig = msg.innerHTML, timer = null;
  function check() {
    var v = inp.value.trim();
    if (!v) { msg.innerHTML = orig; msg.style.color = ''; return; }
    fetch('/app/produk/cek-barcode?code=' + encodeURIComponent(v) + '&except=' + encodeURIComponent(inp.getAttribute('data-except') || 0), { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.found) { msg.textContent = 'Barcode ini sudah dipakai produk "' + j.name + '".'; msg.style.color = 'var(--bad)'; }
        else { msg.textContent = 'Barcode tersedia ✓'; msg.style.color = 'var(--ok)'; }
      }).catch(function () {});
  }
  inp.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(check, 400); });
  inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') e.preventDefault(); });   // pemindai USB mengirim Enter
  btn.addEventListener('click', function () { KScan.open(function (code) { inp.value = code; check(); }); });
  if (inp.value) check();
})();
