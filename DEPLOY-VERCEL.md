# Deploy KasirKu ke Vercel dengan CLI (Postgres + Upstash Redis + Vercel Blob)

## Kenapa sebelumnya error 500?

Data toko (produk, stok per tanggal expired, penjualan, akun, opname) adalah **data relasional** dan disimpan di **PostgreSQL**.
**Upstash Redis dan Vercel Blob tidak bisa menggantikan database SQL.** Jika `DATABASE_URL` belum ada, aplikasi tidak bisa jalan
di Vercel (filesystem-nya hanya-baca, jadi SQLite lokal tidak mungkin) — dan itu yang muncul sebagai **500**.
Penyebab 500 lain yang umum: `APP_SECRET` belum diisi, atau variabel baru belum ikut karena belum *redeploy*.

Versi ini sudah diperbaiki: kalau konfigurasi kurang, Anda akan melihat **halaman penjelasan** (bukan 500 kosong) yang menyebut
persis apa yang kurang, dan `/healthz` menampilkan status semuanya.

| Layanan | Fungsi di aplikasi | Wajib? | Perintah CLI |
|---|---|---|---|
| **PostgreSQL (Neon)** | Semua data toko | **Wajib** | `vercel integration add neon` |
| **Upstash Redis** | Pembatas percobaan login & pendaftaran gratis (berlaku lintas instance) | Opsional (tanpa ini memakai memori lokal) | `vercel integration add upstash` |
| **Vercel Blob** | Gambar produk, logo toko, QRIS, bukti bayar | Opsional (tanpa ini gambar disimpan di database) | `vercel blob create-store kasirku-media --access private` |

---

## 1. Persiapan (sekali saja)

```bash
node -v                      # harus 22.x
npm install -g vercel        # pasang Vercel CLI
vercel login                 # login (ikuti petunjuk di browser)
```

Masuk ke folder proyek lalu hubungkan ke proyek Vercel:

```bash
cd kasirku
npm install
vercel link                  # pilih/buat proyek, mis. "kasirku"
```

> Sudah pernah deploy dan proyeknya sudah ada? `vercel link` lalu pilih proyek yang sama (jangan buat baru).

## 2. Tambah storage lewat CLI

### 2a. PostgreSQL — Neon (WAJIB)

```bash
vercel integration add neon
```

Ikuti pertanyaannya (setujui syarat, pilih paket **Free**, region pilih **Singapore / ap-southeast-1** karena paling dekat ke Indonesia,
hubungkan ke environment **Production** dan **Preview**). Variabel `DATABASE_URL` / `POSTGRES_URL` otomatis ditambahkan ke proyek.
Aplikasi mengenali semua nama variabel dari Neon (termasuk prefix kustom).

### 2b. Upstash Redis (opsional, disarankan)

```bash
vercel integration add upstash
```

Pilih produk **Redis**, paket Free, hubungkan ke proyek. Variabel `KV_REST_API_URL` dan `KV_REST_API_TOKEN` otomatis ditambahkan
(nama `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` juga dikenali).

### 2c. Vercel Blob (opsional, disarankan)

```bash
vercel blob create-store kasirku-media --access private
```

Opsi `--access` wajib. **private** (disarankan): file hanya bisa dibaca lewat aplikasi, jadi bukti pembayaran tidak terbuka untuk umum.
Setelah dibuat, cek variabel yang masuk ke proyek:

```bash
vercel env ls
```

Harus ada **`BLOB_READ_WRITE_TOKEN`** atau **`BLOB_STORE_ID`** (keduanya dikenali). Jika tidak ada satu pun:
buka dashboard Vercel → **Storage** → store `kasirku-media` → **Connect Project** → centang
**"Add a read-write token env var to this connection"**.

Jika Anda membuat store **public**, tambahkan juga `BLOB_ACCESS=public` (lihat langkah 3). Jenis akses di aplikasi harus sama dengan jenis store.

## 3. Isi variabel wajib lainnya

Buat kunci rahasia sesi dan simpan (di PowerShell/CMD/Terminal perintahnya sama):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" | vercel env add APP_SECRET production
```

Akun developer (dibuat otomatis saat pertama kali jalan):

```bash
vercel env add DEV_EMAIL production          # mis. developer@domainanda.com
vercel env add DEV_PASSWORD production       # password kuat, min. 8 karakter
vercel env add DEV_NAME production           # opsional, mis. "Developer"
```

Opsional tapi disarankan:

```bash
vercel env add APP_URL production            # mis. https://kasirku.vercel.app (dipakai pada pesan akun pelanggan)
vercel env add TZ_OFFSET_HOURS production    # 7 = WIB (default), 8 = WITA, 9 = WIT
vercel env add BLOB_ACCESS production        # hanya jika store Blob Anda public: isi "public"
```

> Tambahkan juga ke **preview** bila ingin dipakai di deploy preview (`vercel env add NAMA preview`).
> Semua variabel yang ditambah/diubah **baru berlaku setelah deploy ulang** (langkah 4).

## 4. Deploy

```bash
vercel --prod
```

Tabel database dibuat/diperbarui **otomatis** pada akses pertama (tidak ada langkah migrasi manual). Setelah selesai:

```bash
curl https://NAMA-PROYEK.vercel.app/healthz
```

Hasil yang benar:

```json
{ "ok": true, "checks": { "APP_SECRET": true, "DATABASE_URL": true, ... },
  "db": { "ok": true, "engine": "postgres" }, "redis": { "ok": true }, "blob": { "enabled": true, "access": "private" } }
```

- `"ok": true` + `"engine": "postgres"` = siap dipakai. `redis` dan `blob` boleh `false` bila belum dipasang (aplikasi tetap jalan).
- Buka `https://NAMA-PROYEK.vercel.app/login` dan masuk dengan `DEV_EMAIL` / `DEV_PASSWORD`. **Segera ganti password** di menu Pengaturan developer.
- Kamera scan barcode butuh HTTPS — domain `*.vercel.app` sudah HTTPS.

## 5. Mengatasi error

Cek dulu **`/healthz`** dan log: `vercel logs --prod` (atau `vercel logs NAMA-PROYEK.vercel.app`).

| Yang terlihat | Penyebab | Solusi |
|---|---|---|
| Halaman "Konfigurasi deploy belum lengkap" | Variabel wajib belum ada (daftar ✗ di halaman itu) | Jalankan perintah yang tertera, lalu `vercel --prod` |
| `DATABASE_URL: false` di `/healthz` | Postgres belum ditambah / tidak terhubung ke environment Production | `vercel integration add neon`, pastikan terhubung ke **Production**, lalu `vercel --prod` |
| Halaman "Database belum siap" | URL salah, database Neon sedang "tidur", atau jaringan | Muat ulang beberapa detik kemudian; cek `vercel env ls`; lihat log |
| `APP_SECRET: false` | Kunci belum diisi / kurang dari 16 karakter | Langkah 3, lalu deploy ulang |
| Sudah isi variabel tapi masih sama | Variabel baru belum dipakai | **Deploy ulang**: `vercel --prod` |
| Gambar tidak muncul setelah Blob dipasang | Jenis akses tidak cocok | Store private → `BLOB_ACCESS=private` (default); store public → `BLOB_ACCESS=public`; deploy ulang. Gambar yang gagal diunggah ke Blob otomatis disimpan di database |
| `too many connections` | Terlalu banyak koneksi ke database | Pakai URL *pooled* dari Neon (host berisi `-pooler`), atau set `DB_POOL_MAX=2` |
| Login terkunci "Terlalu banyak percobaan" | Pembatas login (8x gagal / 10 menit) | Tunggu 10 menit |
| Kamera scan tidak terbuka | Browser hanya mengizinkan kamera di HTTPS | Pakai alamat `https://`; atau gunakan tombol foto barcode / ketik manual |

## 6. Update aplikasi berikutnya

```bash
npm install          # bila ada dependensi baru
vercel --prod        # database diperbarui otomatis, data lama aman
```

Domain sendiri: `vercel domains add domainanda.com` lalu atur DNS sesuai petunjuk, dan perbarui `APP_URL`.

## 7. Catatan pengembangan lokal

Untuk coba di komputer, **kosongkan** `DATABASE_URL` di `.env` — aplikasi otomatis memakai SQLite lokal (`node server.js`).
Jangan menarik variabel production ke `.env` lokal (`vercel env pull`) kecuali Anda memang ingin memakai database production dari komputer Anda.
Uji otomatis: `npm test` (SQLite) dan `PG_URL=postgres://user@host:5432/db node test/smoke.js` (PostgreSQL asli).
