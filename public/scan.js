// Pemindai barcode (kamera HP/tablet) — hanya dipakai pemilik & admin. Memuat library html5-qrcode saat pertama dibuka.
// Pakai: KScan.open(function (kode) { ... })
(function () {
  var lib = null, modal = null, scanner = null, onDone = null;
  function loadLib(cb) {
    if (window.Html5Qrcode) return cb();
    if (lib) return lib.addEventListener('load', cb);
    lib = document.createElement('script'); lib.src = '/static/html5-qrcode.min.js?v=1';
    lib.onload = cb; lib.onerror = function () { setMsg('Gagal memuat pemindai. Ketik nomor barcode secara manual.', true); };
    document.head.appendChild(lib);
  }
  function build() {
    if (modal) return;
    modal = document.createElement('div'); modal.className = 'modal';
    modal.innerHTML = '<div class="box"><h2 style="margin-bottom:8px">Scan barcode</h2><div id="scanview"></div>' +
      '<p id="scanmsg" class="hint" style="margin:8px 0"></p>' +
      '<div class="row" style="margin-bottom:8px"><label class="btn" style="margin:0;text-align:center;cursor:pointer">📷 Ambil / pilih foto barcode<input id="scanfile" type="file" accept="image/*" capture="environment" style="display:none"></label></div>' +
      '<div class="inline-in"><input id="scanmanual" placeholder="Atau ketik nomor barcode" inputmode="text" autocomplete="off"><button type="button" class="btn pri" id="scanok" style="flex:0 0 auto">Pakai</button></div>' +
      '<button type="button" class="btn" id="scanclose" style="width:100%;margin-top:10px">Tutup</button></div>';
    document.body.appendChild(modal);
    modal.querySelector('#scanclose').onclick = close;
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
    modal.querySelector('#scanok').onclick = function () { var v = modal.querySelector('#scanmanual').value.trim(); if (v) done(v); };
    modal.querySelector('#scanmanual').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); modal.querySelector('#scanok').click(); } });
    modal.querySelector('#scanfile').onchange = function () {
      var f = this.files && this.files[0]; if (!f) return; this.value = '';
      loadLib(function () {
        var tmp = new Html5Qrcode('scanview', { verbose: false });
        stopCam().then(function () { return tmp.scanFile(f, false); })
          .then(function (t) { done(t); })
          .catch(function () { setMsg('Barcode pada foto tidak terbaca. Coba foto lebih dekat/terang, atau ketik manual.', true); });
      });
    };
  }
  function setMsg(t, bad) { var m = modal && modal.querySelector('#scanmsg'); if (m) { m.textContent = t; m.style.color = bad ? 'var(--bad)' : ''; } }
  function stopCam() {
    if (!scanner) return Promise.resolve();
    var s = scanner; scanner = null;
    return s.stop().catch(function () {}).then(function () { try { s.clear(); } catch (e) {} });
  }
  // Hanya satu hasil yang diterima per pemindaian (kamera bisa mengirim hasil yang sama berkali-kali sebelum berhenti).
  function done(code) {
    var cb = onDone; if (!cb) return;
    onDone = null; close();
    code = String(code || '').trim(); if (code) cb(code);
  }
  function close() { stopCam(); if (modal) modal.classList.remove('on'); }
  function startCam() {
    if (!window.isSecureContext || !navigator.mediaDevices) { setMsg('Kamera hanya bisa dipakai lewat alamat HTTPS (atau localhost). Gunakan tombol foto di bawah, atau ketik manual.', true); return; }
    loadLib(function () {
      var fmt = Html5QrcodeSupportedFormats;   // khusus BARCODE (tanpa QR code)
      scanner = new Html5Qrcode('scanview', { verbose: false, formatsToSupport: [fmt.EAN_13, fmt.EAN_8, fmt.UPC_A, fmt.UPC_E, fmt.CODE_128, fmt.CODE_39, fmt.CODE_93, fmt.ITF, fmt.CODABAR], useBarCodeDetectorIfSupported: true });
      setMsg('Arahkan kamera ke barcode…');
      scanner.start({ facingMode: 'environment' }, { fps: 10, videoConstraints: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, advanced: [{ focusMode: 'continuous' }] }, qrbox: function (w, h) { return { width: Math.floor(w * 0.85), height: Math.floor(Math.min(h, w) * 0.5) }; } },
        function (text) { done(text); }, function () {})
        .catch(function () { scanner = null; setMsg('Kamera tidak bisa dibuka (izin ditolak?). Gunakan tombol foto atau ketik manual.', true); });
    });
  }
  window.KScan = { open: function (cb) { build(); onDone = cb; modal.classList.add('on'); modal.querySelector('#scanmanual').value = ''; setMsg(''); startCam(); }, close: close };
})();
