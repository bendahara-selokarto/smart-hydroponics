# Instalasi & Penggunaan

## A. Coba cepat tanpa perangkat keras (±5 menit)

Butuh Node.js ≥ 22.5.

```bash
cd backend
npm install
node tools/dev-broker.js            # terminal 1: broker MQTT pengembangan
npm start                           # terminal 2: backend + dashboard
npm run simulate -- --nodes 3 --drain   # terminal 3: 3 node virtual
```
Buka **http://localhost:8080**. Node `tandon-01` sengaja dikuras (`--drain`) sehingga dalam
±1 menit terlihat alarm level rendah, pompa diputus (dry-run), lalu pulih setelah "diisi ulang".

## B. Instalasi server lokal (produksi)

Server = PC/mini-PC/Raspberry Pi 4 di jaringan yang sama dengan ESP32. Beri **IP statis**
(mis. `192.168.1.10`) lewat pengaturan router (DHCP reservation).

1. **Mosquitto** — ikuti `broker/README.md` (akun `backend` dan `node`).
2. **Backend**
   ```bash
   git clone <repo> smart-hydroponics && cd smart-hydroponics/backend
   npm install --omit=dev
   cp .env.example .env      # isi MQTT_USER=backend, MQTT_PASS, API_TOKEN
   npm start
   ```
3. **Jalan otomatis saat boot (Linux, systemd)** — `/etc/systemd/system/hydro.service`:
   ```ini
   [Unit]
   Description=Smart Hydroponics backend
   After=network-online.target mosquitto.service
   Wants=network-online.target

   [Service]
   WorkingDirectory=/opt/smart-hydroponics/backend
   ExecStart=/usr/bin/npm start
   Restart=always
   RestartSec=5
   User=hydro

   [Install]
   WantedBy=multi-user.target
   ```
   `sudo systemctl enable --now hydro`. Di Windows gunakan Task Scheduler ("At startup") atau NSSM.
4. **Waktu:** pasang server NTP lokal (opsional, `chrony` dengan `allow 192.168.1.0/24`) agar
   timestamp node akurat. Tanpa NTP, server memakai waktu terima pesan — tetap berfungsi.

## C. Pemasangan node ESP32

1. Instal VS Code + ekstensi PlatformIO.
2. Buka folder `firmware/`, salin `include/secrets.example.h` → `include/secrets.h`, isi:
   `WIFI_SSID`, `WIFI_PASS`, `MQTT_HOST` (IP server), `MQTT_USER=node`, `MQTT_PASS`,
   serta `SITE_ID` dan `NODE_ID` unik per node.
3. Hubungkan ESP32 via USB → **Upload** (`pio run -e esp32dev -t upload`).
4. Buka Serial Monitor (115200): harus tampil `MQTT tersambung sebagai hydro-…`.
5. Node muncul otomatis sebagai tab baru di dashboard. Lakukan kalibrasi (docs/firmware.md).

## D. Penggunaan dashboard (operator)

| Tugas | Cara |
|---|---|
| Melihat kondisi tandon | Pilih tab tandon di bagian atas. Titik hijau = terhubung, merah = ada alarm kritis |
| Membaca pH | Jarum pada skala warna; kotak hitam = rentang target. Teks di samping angka menyatakan dalam/di luar target |
| Menyalakan pompa/aerator manual | Klik **Manual**, lalu geser saklar. Kembali ke **Otomatis** setelah selesai (otomatis kembali sendiri setelah 60 menit tanpa perintah) |
| Pompa tidak mau menyala | Baca keterangan di bawah "Pompa sirkulasi": jika "Ditahan proteksi dry-run", tambah air sampai di atas garis "Pompa boleh jalan" |
| Menangani alarm | Baca daftar Alarm, tangani penyebabnya, klik **Tandai diketahui**. Alarm hilang sendiri saat kondisi normal |
| Mengubah setpoint/jadwal | Buka **Pengaturan parameter**, ubah nilai (field berubah ditandai), klik **Simpan ke node** |
| Melihat tren | Bagian Histori: pilih besaran & rentang; arahkan kursor/sentuh grafik untuk nilai tepat; **Unduh CSV** untuk Excel |

Jika server mati: pompa dan aerator **tetap** berjalan sesuai jadwal terakhir dan proteksi tetap
aktif. Dashboard hanya tidak dapat menampilkan/mengubah apa pun sampai server menyala lagi.

## E. Pemecahan masalah

| Gejala | Periksa |
|---|---|
| Header dashboard "Broker MQTT terputus" | Service Mosquitto berjalan? `MQTT_USER/PASS` di `.env` benar? |
| Node tidak muncul | Serial Monitor node; IP broker di `secrets.h`; firewall port 1883; akun `node` di passwd |
| Perintah "Node tidak menjawab dalam 5 detik" | Sinyal WiFi node (`rssi` di state < −80 dBm = lemah) |
| Nilai sensor "—" | Kabel sensor; alarm `SENSOR_*` menunjukkan sensor mana |
| Kontrol meminta token | Isi token akses = nilai `API_TOKEN` di `backend/.env` |
