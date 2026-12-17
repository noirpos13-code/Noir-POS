// Tampilkan panel QRIS / transfer sesuai pilihan.
(function () {
  var radios = document.querySelectorAll('#payform input[name=method]');
  function show() {
    var v = (document.querySelector('#payform input[name=method]:checked') || {}).value;
    document.querySelectorAll('#payform .pm').forEach(function (p) { p.style.display = p.getAttribute('data-pm') === v ? '' : 'none'; });
  }
  radios.forEach(function (r) { r.addEventListener('change', show); }); show();
})();
