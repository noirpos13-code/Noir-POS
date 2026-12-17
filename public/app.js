// Skrip umum: konfirmasi, pemilih gambar (diperkecil di browser sebelum diunggah), salin teks.
document.addEventListener('submit', function (e) {
  var m = e.target.getAttribute('data-confirm');
  if (m && !window.confirm(m)) e.preventDefault();
});
document.addEventListener('click', function (e) {
  var b = e.target.closest('[data-copy]');
  if (!b) return;
  var el = document.querySelector(b.getAttribute('data-copy'));
  if (el && navigator.clipboard) { navigator.clipboard.writeText(el.innerText || el.value); b.textContent = 'Tersalin ✓'; }
});
// <input type="file" accept="image/*" data-img data-target="#hiddenId" data-max="600" data-quality="0.82" data-png="0">
document.addEventListener('change', function (e) {
  var inp = e.target;
  if (!inp.matches || !inp.matches('input[type=file][data-img]')) return;
  var f = inp.files && inp.files[0];
  var tgt = document.querySelector(inp.getAttribute('data-target'));
  var prev = document.querySelector(inp.getAttribute('data-preview') || '#none');
  if (!f) { if (tgt) tgt.value = ''; return; }
  if (!/^image\//.test(f.type)) { alert('File harus berupa gambar.'); inp.value = ''; return; }
  var max = parseInt(inp.getAttribute('data-max') || '600', 10);
  var png = inp.getAttribute('data-png') === '1';
  var q = parseFloat(inp.getAttribute('data-quality') || '0.82');
  var url = URL.createObjectURL(f), img = new Image();
  img.onload = function () {
    var s = Math.min(1, max / Math.max(img.width, img.height));
    var w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var ctx = cv.getContext('2d');
    if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(img, 0, 0, w, h);
    var data = cv.toDataURL(png ? 'image/png' : 'image/jpeg', q);
    if (tgt) { tgt.value = data; var rm = document.querySelector(inp.getAttribute('data-remove') || '#none'); if (rm) rm.checked = false; }
    if (prev) { prev.src = data; prev.style.display = 'block'; }
    URL.revokeObjectURL(url);
  };
  img.onerror = function () { alert('Gambar tidak dapat dibaca.'); inp.value = ''; };
  img.src = url;
});

// Tema cerah / gelap / otomatis (disimpan di browser)
(function () {
  var root = document.documentElement;
  function cur() { try { return localStorage.getItem('theme') || 'auto'; } catch (e) { return 'auto'; } }
  function mark() { var t = cur(); document.querySelectorAll('[data-theme-set]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-theme-set') === t); }); }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-theme-set]'); if (!b) return;
    var t = b.getAttribute('data-theme-set');
    try { if (t === 'auto') localStorage.removeItem('theme'); else localStorage.setItem('theme', t); } catch (x) {}
    if (t === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t);
    mark();
  });
  mark();
  // Menu navigasi untuk layar sempit / tablet
  var burger = document.getElementById('burger'), menu = document.getElementById('menu');
  if (burger && menu) burger.addEventListener('click', function () { var o = menu.classList.toggle('open'); burger.setAttribute('aria-expanded', o ? 'true' : 'false'); });
})();
