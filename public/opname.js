// Stok opname per tanggal expired: hitung selisih (qty & rupiah, harga modal) langsung; bisa menambah baris tanggal expired baru.
(function () {
  var table = document.getElementById('optable'), seq = 0;
  function rp(n) { n = Math.round(n || 0); return (n < 0 ? '-Rp ' : 'Rp ') + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function rows() { return Array.prototype.slice.call(table.querySelectorAll('tr[data-pid]')); }
  function calc() {
    var cnt = 0, loss = 0, gain = 0;
    rows().forEach(function (tr) {
      var v = tr.querySelector('input.cnt').value.trim(), dq = tr.querySelector('.dq'), dv = tr.querySelector('.dv');
      dq.className = 'r dq'; dv.className = 'r dv';
      if (v === '' || isNaN(+v)) { dq.textContent = '-'; dv.textContent = '-'; return; }
      cnt++; var d = Math.round(+v) - (+tr.getAttribute('data-sys')), val = d * (+tr.getAttribute('data-cost'));
      dq.textContent = (d > 0 ? '+' : '') + d; dv.textContent = rp(val);
      var cls = d < 0 ? ' neg' : d > 0 ? ' pos-n' : ''; dq.className += cls; dv.className += cls;
      if (d < 0) loss += -val; else gain += val;
    });
    var net = gain - loss, n = document.getElementById('opnet');
    document.getElementById('opn').textContent = cnt; document.getElementById('oploss').textContent = rp(loss); document.getElementById('opgain').textContent = rp(gain);
    n.textContent = rp(net); n.className = net < 0 ? 'neg' : net > 0 ? 'pos-n' : '';
    document.getElementById('oplabel').innerHTML = cnt ? (net < 0 ? '<span class="badge bad">RUGI</span>' : net > 0 ? '<span class="badge ok">LEBIH</span>' : '<span class="badge">SESUAI</span>') : '';
    document.getElementById('opsave').disabled = !cnt;
  }
  // Tambah baris tanggal expired baru untuk produk (stok sistem 0, hitung fisiknya)
  function addRow(pid, date, count) {
    var same = rows().filter(function (r) { return r.getAttribute('data-pid') === String(pid); }), last = same[same.length - 1];
    if (!last) return;
    var k = ++seq, tr = document.createElement('tr');
    tr.className = 'newrow'; tr.setAttribute('data-pid', pid); tr.setAttribute('data-cost', last.getAttribute('data-cost')); tr.setAttribute('data-sys', '0'); tr.setAttribute('data-s', last.getAttribute('data-s'));
    tr.innerHTML = '<td><span class="mut">↳ tanggal expired baru</span> <button type="button" class="btn sm bad" data-rmrow>Hapus</button></td>' +
      '<td><input type="date" name="nd_' + pid + '_' + k + '" required></td><td class="r">0</td>' +
      '<td class="r"><input class="cnt" type="number" min="0" step="1" inputmode="numeric" name="nc_' + pid + '_' + k + '"></td><td class="r dq">-</td><td class="r">' + last.children[5].textContent + '</td><td class="r dv">-</td>';
    last.parentNode.insertBefore(tr, last.nextSibling);
    if (date) tr.querySelector('input[type=date]').value = date;
    if (count !== undefined && count !== null) tr.querySelector('input.cnt').value = count;
    return tr;
  }
  table.addEventListener('input', calc);
  table.addEventListener('click', function (e) {
    var a = e.target.closest('[data-addexp]'), r = e.target.closest('[data-rmrow]');
    if (a) { var tr = addRow(a.getAttribute('data-addexp')); if (tr) tr.querySelector('input[type=date]').focus(); calc(); }
    if (r) { r.closest('tr').remove(); calc(); }
  });
  // pulihkan baris tambahan bila validasi gagal
  try { JSON.parse(document.getElementById('opold').textContent).forEach(function (o) { addRow(o.pid, o.d, o.c); }); } catch (e) {}
  document.getElementById('opq').addEventListener('input', function () {
    var q = this.value.trim().toLowerCase();
    rows().forEach(function (tr) { tr.style.display = !q || tr.getAttribute('data-s').indexOf(q) >= 0 ? '' : 'none'; });
  });
  // Enter pada kolom jumlah -> pindah ke baris berikutnya (nyaman untuk input cepat)
  table.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || !e.target.matches('input.cnt')) return;
    e.preventDefault();
    var vis = rows().filter(function (r) { return r.style.display !== 'none'; }), i = vis.indexOf(e.target.closest('tr'));
    if (vis[i + 1]) vis[i + 1].querySelector('input.cnt').focus();
  });
  document.getElementById('opsave').closest('form').addEventListener('submit', function (e) {
    if (!window.confirm(document.getElementById('opsave').getAttribute('data-confirm-msg'))) e.preventDefault();
  });
  var sp = document.getElementById('opsave'); if (sp) sp.disabled = true;
  calc();
})();
