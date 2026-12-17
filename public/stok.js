// Form stok per tanggal expired: tampilkan isian sesuai jenis (tambah = tanggal expired; kurangi/set = pilih batch).
(function () {
  var data = {}, el = document.getElementById('stkdata');
  if (el) { try { data = JSON.parse(el.textContent); } catch (e) {} }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  document.querySelectorAll('[data-stkform]').forEach(function (f) {
    var type = f.querySelector('[data-stk=type]'), inBox = f.querySelector('[data-stk=in]'), bBox = f.querySelector('[data-stk=batch]'),
      bSel = f.querySelector('[data-stk=batchsel]'), prod = f.querySelector('select[name=product_id]');
    function sync() {
      var t = type.value, many = bSel.options.length > 2;   // opsi pertama = otomatis; >1 batch
      inBox.style.display = t === 'in' ? '' : 'none';
      inBox.querySelectorAll('input').forEach(function (i) { i.disabled = t !== 'in'; });
      bBox.style.display = t === 'in' ? 'none' : '';
      bSel.disabled = t === 'in';
      bSel.options[0].disabled = t === 'set' && many;          // "set jumlah" wajib memilih tanggal expired bila ada >1 batch
      if (t === 'set' && many && bSel.value === '') bSel.selectedIndex = 1;
    }
    function fill() {
      if (!prod) return;
      var list = data[prod.value] || [], h = '<option value="">Otomatis (paling dekat expired)</option>';
      list.forEach(function (b) { h += '<option value="' + b.id + '">' + esc(b.label) + ' — ' + b.qty + '</option>'; });
      bSel.innerHTML = h; sync();
    }
    type.addEventListener('change', sync);
    if (prod) prod.addEventListener('change', fill);
    sync();
  });
})();
