# KasirKu — Aplikasi Kasir Multi-Toko (Node.js + PostgreSQL)

Aplikasi kasir berlangganan (SaaS) untuk toko, rumah makan, swalayan, dll. Ditulis **100% JavaScript (Node.js)**, hanya 2 dependensi (`pg`, `nodemailer`), siap di-deploy **gratis ke Vercel** + database gratis Neon.

## Fitur
**Untuk toko (Pemilik, Admin & Kasir)**
- Kasir/POS: cari produk, keranjang, diskon **persen (%) atau potongan rupiah**, metode bayar (tunai/QRIS/transfer/debit), kembalian otomatis
- Cetak faktur: thermal **58 mm / 80 mm** atau **A4**, memuat **logo, nama toko, alamat, media sosial, diskon**, catatan kaki
- Produk: nama, SKU, kategori, satuan, **harga modal + margin % → harga jual otomatis** (atau isi harga jual → margin terhitung), **foto produk**
- Stok: tambah / kurangi / set, riwayat pergerakan, peringatan stok menipis, stok otomatis berkurang saat jual & kembali saat transaksi dibatalkan
- Laporan **harian, bulanan, tahunan** (omzet, diskon, modal, keuntungan, margin, produk terlaris) + **unduh Excel (.xlsx)** dengan rumus keuntungan
- Pengaturan toko: ganti nama toko, logo, alamat, Instagram/Facebook/TikTok/WhatsApp/Website, ukuran kertas
- Pemilik bisa menambah/menonaktifkan **akun kasir** (dibatasi sesuai paket)

**Untuk Developer (penyedia layanan)**
- Satu akun developer khusus (dibuat otomatis dari `DEV_EMAIL` / `DEV_PASSWORD`)
- Buat **paket langganan bebas** (durasi hari & harga bebas: 1 bulan, 1 tahun, atau lainnya)
- Halaman pesanan publik → pelanggan isi data (**wajib email & no. HP**) → bayar **QRIS** (+ kode unik) → unggah bukti
- Developer cek pembayaran → **Setujui** → toko + akun pemilik dibuat otomatis, **akun dikirim ke WhatsApp & email pelanggan**
- Tambah pelanggan manual, perpanjang manual, nonaktifkan toko, kirim ulang akun
- **Persetujuan ganti password**: pelanggan (pemilik/kasir) hanya bisa *mengajukan*, baru berlaku setelah developer menyetujui. Developer mengganti password sendiri langsung.
- Langganan berakhir → toko otomatis terkunci sampai diperpanjang (pemilik bisa bayar perpanjangan lewat QRIS)

## Fitur baru (versi 1.1)
**Tampilan**
- **Responsif untuk tablet & HP**: menu jadi tombol ☰ di layar ≤ 1100 px, kasir 2 kolom di tablet, tombol/kolom isian lebih besar untuk layar sentuh.
- **Tema cerah / gelap / otomatis**: tombol ☀ ☾ Auto di pojok kanan atas, pilihan tersimpan di browser.

**Pemilik toko (pelanggan)**
- **Logo toko di faktur**: Menu *Toko* → unggah logo → tampil di faktur cetak (otomatis hitam-putih tajam untuk printer thermal). Tombol *Lihat contoh faktur* untuk pratinjau.
- **Akun Admin** (menu *Akun Admin*): admin bisa kelola produk, tambah stok, stok opname, scan barcode, dan merangkap kasir. Admin **tidak bisa** memperpanjang langganan dan **tidak bisa** mengubah password sendiri — password admin hanya diubah pemilik (Akun Admin → Edit → *Ganti password admin*, berlaku langsung). Batas jumlah admin mengikuti paket.
- **Stok opname** (menu *Stok Opname*): isi stok fisik tiap produk → selisih (qty) dan **nilai rupiah berdasarkan harga modal** dihitung langsung, ditandai **RUGI / LEBIH / SESUAI**. Setelah disimpan stok sistem otomatis disesuaikan, tercatat di riwayat stok, dan bisa diunduh sebagai Excel.
- **Barcode saat tambah produk**: scan lewat **kamera HP/tablet**, **ketik nomor manual**, atau **kosongkan** untuk produk tanpa barcode. Barcode tidak boleh ganda dalam satu toko. Scan di **form produk** hanya untuk pemilik & admin. Di halaman **Kasir**, **semua akun (pemilik, admin, kasir)** bisa scan barcode saat mencari barang: tombol **📷 Scan** (kamera) atau scanner USB/Bluetooth (scan lalu Enter di kolom cari) — produk langsung masuk keranjang. Pemindai hanya membaca **barcode** (EAN, UPC, Code 128/39/93, ITF, Codabar) — QR code diabaikan — dan satu pemindaian hanya menambah satu kali.
  - Kamera butuh alamat **HTTPS** (Vercel otomatis HTTPS) atau `localhost`. Jika dibuka lewat `http://192.168.x.x` di HP, kamera live diblokir browser; gunakan tombol **Ambil/pilih foto barcode** atau ketik manual.

**Developer**
- **Paket gratis & demo**: Menu *Paket* → *Tambah paket* → jenis **Berbayar / Gratis / Demo**. Paket **Gratis** bisa dipilih **seumur hidup** atau durasi hari; paket **Demo** pilih **3 atau 7 hari**. Paket *Demo Gratis 3 Hari* & *7 Hari* dibuat otomatis. Tiap paket bisa dibatasi jumlah admin, kasir, dan produk (0 = tanpa batas).
  - Pelanggan memilih **Coba gratis** di halaman depan → akun langsung dibuat (atau perlu persetujuan developer, atur di menu Paket). Demo hanya bisa sekali per email/nomor HP.
  - Developer juga bisa memilih paket gratis saat *Tambah pelanggan manual*.
- **Pembayaran** (menu baru): aktifkan **QRIS** dan/atau **Transfer bank**; tambah banyak rekening (BCA, BRI, BNI, Mandiri, BSI, CIMB, Permata, Bank Aceh Syariah, SeaBank, Jago, dll., dompet digital GoPay/OVO/DANA/ShopeePay/LinkAja, atau ketik bank lain). Pelanggan memilih QRIS atau rekening tujuan di halaman bayar; metode & rekening tampil di detail pesanan.
- **Monitoring** (menu baru): pelanggan aktif, **online sekarang** (aktif ≤ 5 menit), terakhir aktif, transaksi hari ini, omzet bulan ini, jumlah produk/akun, sisa masa aktif; filter aktif / online / segera berakhir / berakhir; pencarian.
- **Keuntungan** (menu baru): pendapatan **sejak berjalan** dan per tahun/bulan (dengan akumulasi), per paket, per metode bayar, plus pencatatan **biaya operasional** (domain, hosting, gateway WA, dll.) → keuntungan bersih. Pendapatan dihitung dari harga paket pesanan lunas (kode unik tidak dihitung).

**Upgrade dari versi lama**: cukup ganti kode lalu jalankan ulang. Tabel & kolom baru dibuat otomatis (data lama aman). Tidak ada dependensi baru di `package.json`; pemindai barcode memakai library `html5-qrcode` (Apache-2.0) yang sudah disertakan di `public/`.

## Tambahan versi 1.2–1.3 — Tanggal expired & stok per tanggal expired
Stok dicatat **per tanggal expired (batch)**, tidak digabung. Contoh: produk minuman dengan 3 tanggal expired akan tampil 3 baris di daftar stok, masing-masing dengan jumlah sendiri.

- **Tambah produk**: kolom *Tanggal expired stok awal* (opsional). Stok awal menjadi batch pertama.
- **Tambah stok** (menu Stok atau tombol *Stok* di daftar produk): isi tanggal expired barang yang masuk. Tanggal **berbeda** = batch baru (terpisah); tanggal **sama** = menambah batch yang sudah ada; kosong = batch "Tanpa expired".
- **Kurangi / Set jumlah**: pilih batch (tanggal expired) yang dikoreksi. "Kurangi" tanpa memilih batch otomatis mengambil yang **paling dekat expired dulu (FEFO)**.
- **Penjualan (kasir)** otomatis mengurangi batch yang paling dekat expired lebih dulu. **Pembatalan transaksi** mengembalikan stok ke batch (tanggal expired) yang sama.
- **Halaman Stok** menampilkan *Stok per tanggal expired* (produk · tanggal · jumlah · status · total stok produk). **Daftar produk** menampilkan tiap tanggal expired beserta jumlahnya. Penanda: merah = sudah kedaluwarsa / hari ini, kuning = ≤ 30 hari, hijau = aman. Filter **Kedaluwarsa / ≤ 30 hari**; kartu *Segera kedaluwarsa* di Dashboard dan Stok (per batch).
- **Stok opname per tanggal expired**: setiap baris = produk + tanggal expired, dengan stok sistem dan stok fisik sendiri; selisih & nilai rupiah (harga modal) dihitung per baris. Tanggal expired yang belum tercatat bisa ditambah lewat tombol **+ Tanggal expired** pada produk. Detail & Excel opname memuat kolom tanggal expired. Menghitung 0 menghapus batch tersebut.
- Total stok produk selalu = jumlah semua batch-nya. Data lama (stok tanpa batch) otomatis dijadikan satu batch berisi tanggal expired produk lama saat aplikasi dijalankan — tidak ada langkah manual.
- Penjualan tidak diblokir otomatis untuk batch yang sudah kedaluwarsa.
- Perbaikan kecil: isian form yang gagal divalidasi tidak lagi "nyangkut" ke form lain.

## Deploy ke Vercel (CLI) — Postgres + Upstash Redis + Vercel Blob
Panduan langkah demi langkah ada di **`DEPLOY-VERCEL.md`**. Ringkas: `vercel integration add neon` (database, wajib), `vercel integration add upstash` (Redis untuk pembatas login), `vercel blob create-store kasirku-media --access private` (gambar), isi `APP_SECRET`/`DEV_EMAIL`/`DEV_PASSWORD`, lalu `vercel --prod`. Cek status di `/healthz`. Jika konfigurasi kurang, aplikasi menampilkan halaman penjelasan (bukan error 500 kosong).

---
## 1. Instalasi di komputer sendiri (lokal)
Butuh **Node.js 22 atau lebih baru** (https://nodejs.org).

```bash
cd kasirku
npm install
cp .env.example .env        # Windows: copy .env.example .env
npm start
```
Buka http://localhost:3000. Tanpa `DATABASE_URL`, aplikasi memakai database SQLite lokal (`data.sqlite`) dan otomatis membuat tabel + akun developer.

Login developer default: `developer@kasir.test` / `Developer#12345` (ubah lewat `DEV_EMAIL` & `DEV_PASSWORD` di `.env`, **sebelum** pertama kali dijalankan).

Uji otomatis (opsional): `npm test` → harus menampilkan "SEMUA 271 PENGUJIAN LULUS".

### Alur pemakaian
1. Login developer → **Pengaturan**: unggah gambar **QRIS** Anda, isi catatan pembayaran → **Paket**: atur harga/durasi.
2. Bagikan halaman depan (`/`) ke calon pelanggan. Pelanggan memilih paket → bayar QRIS → unggah bukti.
3. Developer buka **Pesanan** → cocokkan nominal (termasuk kode unik) dengan mutasi QRIS → **Setujui**. Akun dikirim otomatis; jika gateway belum dipasang, klik **Kirim manual via WhatsApp** / **email** (pesan sudah terisi).
4. Pelanggan login di `/login`, mengatur toko, produk, stok, lalu berjualan.

---
## 2. Hosting GRATIS di Vercel (langkah demi langkah)

### Langkah A — Database gratis (Neon)
1. Daftar di https://neon.tech (gratis, tanpa kartu kredit) → **Create project** (pilih region **Singapore** agar cepat).
2. Di dashboard Neon salin **Connection string** (bentuk `postgresql://user:pass@ep-xxxx.../neondb?sslmode=require`). Ini nilai `DATABASE_URL`.

### Langkah B — Unggah kode ke GitHub
1. Buat akun di https://github.com lalu **New repository** (private boleh).
2. Ekstrak ZIP ini, lalu dari foldernya:
   ```bash
   git init && git add . && git commit -m "KasirKu"
   git branch -M main
   git remote add origin https://github.com/USERNAME/kasirku.git
   git push -u origin main
   ```
   (File `.env` tidak ikut terunggah karena ada di `.gitignore`.)
   *Tanpa GitHub:* bisa pakai CLI → `npm i -g vercel` lalu jalankan `vercel` di folder proyek.

### Langkah C — Import ke Vercel
1. Daftar/masuk di https://vercel.com (pakai akun GitHub, gratis).
2. **Add New… → Project** → pilih repo `kasirku` → **Import**.
3. **Framework Preset: Other**. Biarkan Build Command, Output Directory, Install Command **kosong**.
4. Buka **Environment Variables** dan isi:

| Nama | Isi |
|---|---|
| `APP_SECRET` | teks acak ≥16 karakter (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
| `DATABASE_URL` | connection string Neon dari Langkah A |
| `DEV_NAME` | nama developer |
| `DEV_EMAIL` | email login developer |
| `DEV_PASSWORD` | password developer (kuat!) |
| `APP_URL` | (opsional) `https://nama-proyek.vercel.app` |
| `TZ_OFFSET_HOURS` | (opsional) `7` WIB / `8` WITA / `9` WIT |
| `RESEND_API_KEY` + `MAIL_FROM` *atau* `SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS` | (opsional) kirim akun via email |
| `WA_TOKEN` | (opsional) token gateway WhatsApp Fonnte |

5. Klik **Deploy**. Tunggu selesai, lalu buka alamat `https://nama-proyek.vercel.app`.
6. Tabel database dibuat **otomatis** saat pertama kali dibuka (tidak perlu perintah migrasi). Login di `/login` dengan `DEV_EMAIL` & `DEV_PASSWORD`, lalu lakukan "Alur pemakaian" di atas.

Mengubah environment variable? Setelah menyimpan, lakukan **Deployments → ⋯ → Redeploy**.

### Cara kirim akun ke email & WhatsApp (gratis)
- **Gratis tanpa gateway:** di panel developer setelah "Setujui", klik **Kirim manual via WhatsApp** (membuka WhatsApp dengan pesan siap kirim) atau **via email**.
- **Email otomatis:** Resend (gratis, perlu domain terverifikasi) atau SMTP Gmail (aktifkan *App Password*; `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`).
- **WhatsApp otomatis:** gateway pihak ketiga seperti Fonnte (ada paket gratis terbatas; sebagian paket berbayar). Isi `WA_TOKEN`. WhatsApp resmi tidak menyediakan pengiriman otomatis gratis.

### Cetak ke printer tertentu
Faktur dicetak lewat dialog cetak browser ke printer yang terpasang di komputer/HP kasir. Atur **Pengaturan Toko → Ukuran kertas** (58 / 80 mm / A4). Di dialog cetak pilih printer thermal Anda, margin **None**, matikan *Headers and footers*. Aktifkan "Langsung buka dialog cetak" agar otomatis setelah transaksi.

---
## 3. Catatan penting (baca!)
- **Pembayaran QRIS diverifikasi manual oleh developer.** QRIS statis tidak punya notifikasi otomatis; kode unik pada nominal membantu mencocokkan mutasi. Pembayaran otomatis penuh memerlukan payment gateway (Midtrans/Xendit) — belum termasuk.
- **Ketentuan Vercel:** paket gratis (Hobby) ditujukan untuk **penggunaan pribadi/non-komersial**. Menjual langganan ke pelanggan termasuk penggunaan komersial; untuk bisnis sungguhan sebaiknya pakai Vercel Pro atau hosting lain yang mengizinkan (kode ini biasa Node.js, bisa dijalankan dengan `npm start` di VPS/Railway/Render).
- Neon gratis memiliki batas penyimpanan (±0,5 GB) dan database "tidur" saat tidak dipakai (request pertama bisa lambat beberapa detik). Foto produk dan logo diperkecil otomatis di browser lalu disimpan di database.
- Ganti `DEV_PASSWORD` default. Password developer setelah dibuat dapat diganti di menu **Pengaturan**. (Perubahan `DEV_PASSWORD` di env **tidak** mengubah akun yang sudah ada.)
- Lupa password pelanggan: pelanggan mengajukan lewat menu Password setelah login; jika tidak bisa login sama sekali, developer menekan **Reset & kirim ulang akun** pada pesanan pelanggan tersebut.
- Cadangkan database Anda secara berkala (Neon menyediakan fitur backup/branch).

## Struktur proyek
```
api/index.js     entry Vercel (serverless)      server.js   server lokal
lib/             db, router+sesi, keamanan, xlsx, notifikasi, laporan, guard
routes/          public.js (landing, order, bayar, login), app.js (toko), dev.js (developer)
views/           tampilan (template JS, otomatis di-escape)
public/          CSS & JS klien (POS, form produk)
test/            uji end-to-end   scripts/migrate.js  migrasi manual (opsional)
```
