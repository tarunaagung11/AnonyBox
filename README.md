# SuaraRapat — Web Keluhan Anonim Real-Time (Self-Hosted)

Aplikasi web keluhan/masukan real-time untuk **General Meeting** yang berjalan 100% lokal (on-premise / jaringan Wi-Fi kantor) tanpa bergantung layanan cloud eksternal.

Peserta scan QR Code di layar proyektor → mengisi nama, divisi, kategori, dan keluhan → **keluhan langsung tampil secara anonim di layar proyektor**, sementara **identitas pelapor tersimpan terpisah** dan hanya dapat dilihat oleh tim internal melalui Dashboard Admin.

## Fitur Utama

- **Pemisahan Data di Level Database & Real-time**
  - Tabel publik (`complaints`) dan tabel identitas (`complaint_identities`) dipisahkan.
  - Halaman layar proyektor (`/display/:slug`) dan jalur Socket.IO publik **tidak pernah menerima** data `nama` atau `divisi` (aman dari *Inspect Element / Network Tab*).
- **3 Halaman Khusus**
  - **Form Peserta (`/s/:slug`)**: Mobile-first, tanpa login, cukup isi **Nama**, **Divisi**, dan **Masukan / Keluhan** dengan jaminan anonim & rahasia.
  - **Layar Proyektor (`/display/:slug`)**: Real-time tanpa refresh, panel **QR Code** permanen otomatis menggunakan IP LAN/Wi-Fi, mode Gelap/Terang, tombol Jeda, Fullscreen, dan mode **Sorotan (Spotlight)**.
  - **Dashboard Admin (`/admin`)**: Login terlindungi cookie `HttpOnly`, buat & kelola sesi rapat, tombol **Tampilkan QR** & download QR PNG, buka/tutup form, toggle **Langsung Tampil** vs **Moderasi Admin**, tombol **Sembunyikan (Hide darurat)** & **Sorot di Layar**, lihat nama & divisi pelapor, catat status tindak lanjut internal (`Baru` / `Diproses` / `Selesai`), dan **Export CSV (Excel)**.

## Cara Menjalankan

Prasyarat: **Node.js v22.5+** (menggunakan `node:sqlite` bawaan, tanpa kompilasi tambahan).

```bash
npm install
npm start
```

Saat pertama kali dijalankan, aplikasi otomatis membuat database SQLite di `data/keluhan.db`, akun admin awal, dan sesi default `general-meeting`.

### Akses Halaman

| Halaman | URL |
| :--- | :--- |
| Form Peserta (QR) | `http://<IP-LAN-ANDA>:3000/s/general-meeting` |
| Layar Proyektor | `http://localhost:3000/display/general-meeting` |
| Dashboard Admin | `http://localhost:3000/admin` |

- **Login Admin Awal:** `admin` / `admin123` *(segera ganti lewat menu **Ganti Password** di Dashboard Admin atau atur di file `.env` sebelum pertama kali dijalankan)*.

## Konfigurasi Opsional (`.env`)

Salin `.env.example` menjadi `.env` jika ingin mengubah port, akun awal, jeda anti-spam, atau alamat URL tetap:

```env
PORT=3000
PUBLIC_BASE_URL=
ADMIN_USERNAME=admin
ADMIN_PASSWORD=admin123
SESSION_SECRET=ganti-dengan-secret-acak-yang-kuat
RATE_LIMIT_SECONDS=10
```

## Checklist Hari-H General Meeting

1. Pastikan laptop panitia/server dan HP peserta berada pada **jaringan Wi-Fi / LAN yang sama**.
2. Jalankan `npm start` dan cek alamat `Jaringan LAN` yang tercetak di terminal (misal `http://192.168.1.25:3000`).
3. Jika Windows Firewall meminta izin akses jaringan untuk Node.js, pilih **Allow / Izinkan pada Private Network** agar HP peserta dapat membuka form lewat QR Code.
4. Buka `/display/general-meeting` di layar proyektor lalu klik **Fullscreen**.
5. Buka `/admin` di laptop panitia/moderator untuk memantau identitas pelapor, melakukan hide darurat bila perlu, atau menyorot keluhan yang sedang dibahas.

## Deploy di TrueNAS (Docker / Docker Compose)

Proyek ini sudah dilengkapi `Dockerfile` dan `docker-compose.yml` untuk langsung dijalankan di TrueNAS SCALE (Apps → Custom App / Docker Compose atau via SSH):

1. Salin atau `git clone` folder proyek ini ke dataset TrueNAS Anda (misal `/mnt/tank/apps/keluhan`).
2. Edit `docker-compose.yml`:
   - Ubah `ADMIN_PASSWORD` dan `SESSION_SECRET`.
   - Opsional: isi `PUBLIC_BASE_URL=http://<IP-TRUENAS-ANDA>:3000` (atau domain reverse proxy jika pakai Nginx Proxy Manager / Traefik).
3. Jalankan container:
   ```bash
   docker compose up -d --build
   ```
4. Database SQLite otomatis tersimpan permanen di folder `./data` pada dataset TrueNAS Anda.
5. Akses dari browser manapun di jaringan kantor: `http://<IP-TRUENAS-ANDA>:3000`.
