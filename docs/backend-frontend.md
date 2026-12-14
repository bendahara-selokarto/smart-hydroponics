# Modul Backend & Frontend

## Backend (`backend/`)

Node.js ≥ 22.5. Dependensi runtime hanya **`mqtt`**; HTTP memakai `node:http`, database memakai
`node:sqlite` bawaan, sehingga instalasi ringan dan tidak butuh compiler native.

| Modul | Tanggung jawab |
|---|---|
| `src/config.js` | Membaca `.env` dan environment variable → objek konfigurasi |
| `src/schema.sql` | Skema database (lihat database.md) |
| `src/db.js` | Seluruh query SQL: node, telemetri (+agregasi bucket), alarm (raise idempoten/clear/ack), event, audit perintah, retensi |
| `src/protocol.js` | Kontrak MQTT sisi server: parsing & validasi topik, spesifikasi field konfigurasi, validasi perintah, normalisasi timestamp |
| `src/mqtt-bridge.js` | Klien MQTT: subscribe `hydro/+/+/+`, memproses tiap jenis pesan, rekonsiliasi alarm dari `state`, deteksi node diam (stale), kirim perintah & menunggu `ack` |
| `src/hub.js` | Server-Sent Events: menyiarkan data real-time ke semua browser, heartbeat 15 s |
| `src/api.js` | Router REST, otentikasi token untuk operasi tulis, ekspor CSV, penyaji file statis dashboard (aman dari path traversal) |
| `src/app.js` | Merakit semua modul + job retensi; `start()`/`stop()` (dipakai juga oleh test) |
| `src/server.js` | Titik masuk `npm start`, shutdown rapi pada SIGINT/SIGTERM |
| `tools/simulator.js` | Node ESP32 virtual dengan protokol identik (demo & uji integrasi); `--drain` mendemokan dry-run |
| `tools/dev-broker.js` | Broker MQTT in-process untuk pengembangan (tanpa auth — bukan produksi) |

### Keputusan desain penting
- **Rekonsiliasi alarm:** `event` alarm bisa hilang (QoS 0). Karena `state` (retained) selalu
  memuat daftar alarm aktif, backend menyamakan tabel `alarms` dengan daftar itu setiap kali
  `state` tiba. Hasilnya sama walaupun event hilang atau backend restart.
- **Pesan retained ≠ node hidup:** saat backend (re)subscribe, broker mengirim ulang pesan
  retained. Pesan ini tidak memperbarui `last_seen`, sehingga node yang sebenarnya mati
  tidak tampil "online".
- **`ack` set_config OK → config langsung diperbarui** di database, tidak bergantung pada pesan
  `config` terpisah yang bisa hilang.
- **Node offline → perintah ditolak 409** agar operator tidak mengira perintah terkirim.

## Frontend (`frontend/`)

HTML + CSS + JavaScript modul, tanpa build step dan tanpa CDN (dashboard tetap jalan di LAN
tanpa internet). Disajikan langsung oleh backend di `/`.

| File | Tanggung jawab |
|---|---|
| `index.html` | Struktur halaman: tab node, pH, pembacaan, tandon, kontrol, alarm, histori, pengaturan |
| `style.css` | Tema terang/gelap otomatis, responsif sampai layar ponsel, fokus keyboard terlihat, `prefers-reduced-motion` |
| `app.js` | State, panggilan API, SSE real-time, render, kontrol, form pengaturan (hanya mengirim field yang diubah) |
| `chart.js` | Grafik garis SVG: satu besaran + pita target (setpoint), celah saat data hilang, crosshair & tooltip |

### Fitur dashboard
- **Tab per node** dengan titik status (hijau online, abu offline, merah ada alarm kritis).
- **pH** ditampilkan di atas skala indikator universal 0–14 dengan kotak rentang target.
- **Tandon** digambar dengan garis "pompa mati" dan "pompa boleh jalan"; air berubah merah saat dry-run.
- **Kontrol:** mode Otomatis/Manual, saklar pompa & aerator (aktif hanya di Manual), keterangan
  saat pompa ditahan proteksi, pesan hasil dari node.
- **Alarm:** daftar aktif atau riwayat, ikon + label tingkat (tidak hanya warna), tombol "Tandai diketahui".
- **Histori:** pilih besaran & rentang (1 jam–7 hari), tabel data (alternatif aksesibel), unduh CSV.
- **Pengaturan:** semua parameter + kalibrasi; field yang diubah ditandai; validasi di server & node.
- **Token akses:** disimpan di `localStorage` browser bila server memakai `API_TOKEN`.
