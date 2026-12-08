# IPM E-VOTING

*Satu Suara, Menentukan Masa Depan Organisasi.*

Sistem pemilihan Ketua dan Wakil Ketua IPM berbasis web: login pemilih, voting dengan klik foto, dashboard admin, QR Code, dan hasil otomatis (grafik + persentase).

**Teknologi:** Node.js 20+, Express, SQLite (`better-sqlite3`), Chart.js, frontend HTML/CSS/JS tanpa proses build.

> Catatan: proyek ini memakai Node.js + SQLite (bukan Supabase) agar cukup dijalankan di **satu server** tanpa layanan pihak ketiga. Semua fitur yang diminta tersedia.

## 1. Menjalankan

```bash
npm install
npm start
```

Buka `http://localhost:3000`. Admin di `http://localhost:3000/admin`.

Saat pertama kali dijalankan, akun admin dibuat otomatis dan **kata sandinya dicetak di terminal** (hanya sekali). Anda diminta menggantinya saat masuk pertama. Alternatif: set `ADMIN_USERNAME` dan `ADMIN_PASSWORD` (min. 10 karakter) sebelum menjalankan.

Variabel lingkungan opsional:

| Variabel | Fungsi |
|---|---|
| `PORT` | Port server (default 3000) |
| `DATA_DIR` | Lokasi database, foto, backup (default `./data`) |
| `TRUST_PROXY=1` | Wajib jika di belakang Nginx/Cloudflare/hosting (agar IP & HTTPS terbaca benar) |
| `COOKIE_SECURE=true` | Paksa cookie hanya lewat HTTPS (disarankan saat live) |
| `TIMEZONE` | Zona waktu laporan (default `Asia/Jakarta`) |

## 2. Agar bisa dibuka dari HP siswa

HP siswa harus bisa menjangkau server. Pilihan:

1. **Jaringan sekolah (paling sederhana):** jalankan di satu komputer yang terhubung ke WiFi sekolah. Cari alamat IP komputer itu (mis. `192.168.1.20`), lalu siswa membuka `http://192.168.1.20:3000`. Atur alamat itu di Admin → Pemilihan → *Alamat website resmi* agar QR Code benar.
2. **Hosting internet:** deploy ke VPS/hosting Node.js (Railway, Render, VPS, dll.) dengan domain + HTTPS, set `TRUST_PROXY=1` dan `COOKIE_SECURE=true`. **Pastikan hosting memiliki penyimpanan persisten** untuk folder `DATA_DIR` (database dan foto). Hosting dengan disk sementara akan menghapus suara saat restart.

## 3. Alur penggunaan panitia

1. Masuk `/admin`, ganti kata sandi.
2. **Pemilihan:** isi nama sekolah, periode, jadwal, alamat website resmi; unggah logo IPM dan sekolah.
3. **Kandidat:** tambah pasangan calon (nomor urut, foto, visi, misi, program).
4. **Pemilih:** impor Excel/CSV (kolom `nis, nama, kelas`). Setelah impor, **unduh/cetak kartu pemilih** — kode verifikasi hanya muncul sekali.
5. **QR Code:** unduh PNG atau cetak, tempel/bagikan.
6. **Uji coba** dengan data contoh jika perlu (`npm run seed:demo`), lalu bersihkan dengan `node scripts/reset-election.js --yes` (server dimatikan).
7. Buka pemilihan (otomatis sesuai jadwal atau tombol manual). Pantau partisipasi di Ringkasan.
8. Tutup pemilihan → **Publikasikan hasil** → unduh laporan PDF/Excel.

## 4. Keamanan & kerahasiaan suara

- **Database terpisah:** `identity.db` (pemilih, kandidat, log) dan `ballots.db` (suara). Tabel suara hanya berisi token acak, nomor kandidat, dan tanda tangan HMAC — **tanpa ID pemilih dan tanpa waktu**. Tidak ada kolom yang menghubungkan suara dengan pemilih.
- **Satu suara per akun:** penandaan "sudah memilih" dan penyimpanan suara berlangsung dalam **satu transaksi atomik**; klik berulang atau permintaan bersamaan hanya menghasilkan satu suara (diuji 12 permintaan serentak).
- **Suara tidak dapat diubah/dihapus** (trigger database). Log aktivitas juga tidak dapat diubah. Pemeriksaan integritas membandingkan tanda tangan setiap suara dengan jumlah pemilih yang memilih.
- Kode verifikasi dan kata sandi disimpan sebagai **hash scrypt**; akun terkunci sementara setelah beberapa kali salah.
- Perlindungan CSRF, cookie HttpOnly, header keamanan (CSP), pembatas permintaan, validasi unggahan gambar berdasarkan isi berkas.
- Hasil sementara hanya untuk Superadmin; hasil publik hanya setelah pemilihan **ditutup** dan **dipublikasikan**.
- Data kandidat dikunci setelah ada suara masuk.
- Peran: **Superadmin** (akses penuh) dan **Panitia** (kelola pemilih/kandidat, lihat partisipasi, tanpa akses hasil sementara dan kontrol pemilihan).

**Keterbatasan yang jujur:** panitia dengan akses server/berkas database tetap dapat, secara teknis, meneliti pola waktu akses. Untuk pemilihan sekolah ini sudah memadai; jangan membagikan berkas backup `ballots` bersama `identity` kepada pihak yang tidak berwenang.

## 5. Backup

Backup otomatis setiap 6 jam dan saat server menyala (folder `data/backups`, 14 terakhir disimpan). Dapat diunduh dari Admin → *Admin & Backup*. **Salin folder `data/` secara berkala ke tempat lain.** Berkas `data/*.key` (kunci rahasia) harus ikut dicadangkan.

## 6. Pengujian

```bash
npm test
```

Menjalankan 74 pemeriksaan otomatis: login, hak akses, voting bersamaan, anti-ganda, hasil & persentase, kekekalan suara, QR, ekspor, backup.
