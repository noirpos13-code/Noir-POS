// Form paket: tampilkan kolom sesuai jenis paket (berbayar / gratis / demo).
(function () {
  var f = document.getElementById('planform'); if (!f) return;
  function sync() {
    var kind = (f.querySelector('input[name=kind]:checked') || {}).value || 'paid';
    var mode = (f.querySelector('input[name=duration_mode]:checked') || {}).value;
    f.querySelectorAll('[data-kind]').forEach(function (el) {
      var on = el.getAttribute('data-kind').split(' ').indexOf(kind) >= 0;
      if (el.id === 'daysbox' && kind === 'free' && mode === 'lifetime') on = false;
      el.style.display = on ? '' : 'none';
      el.querySelectorAll('input,select').forEach(function (i) { i.disabled = !on; });
    });
  }
  f.addEventListener('change', sync); sync();
})();
