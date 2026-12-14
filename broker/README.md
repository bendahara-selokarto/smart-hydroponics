# Broker MQTT (Mosquitto)

File:

| File | Isi |
|---|---|
| `mosquitto.conf` | Listener 1883 (LAN), wajib login, persistence, batas ukuran pesan |
| `hydro.acl` | Hak akses per peran: `backend` (baca semua, kirim perintah) dan `node` (kirim data, terima perintah) |

## Linux / Raspberry Pi

```bash
sudo apt install mosquitto mosquitto-clients
sudo cp mosquitto.conf /etc/mosquitto/conf.d/hydro.conf
sudo cp hydro.acl /etc/mosquitto/hydro.acl
sudo mosquitto_passwd -c /etc/mosquitto/hydro.passwd backend   # buat file + akun backend
sudo mosquitto_passwd    /etc/mosquitto/hydro.passwd node      # akun node
sudo chown mosquitto: /etc/mosquitto/hydro.passwd /etc/mosquitto/hydro.acl
sudo chmod 600 /etc/mosquitto/hydro.passwd
sudo systemctl restart mosquitto
```

> Jika `/etc/mosquitto/mosquitto.conf` bawaan sudah punya `listener`/`persistence`,
> hapus baris ganda tersebut dari salah satu file agar Mosquitto mau start.

## Windows

1. Instal Mosquitto dari mosquitto.org (default `C:\Program Files\mosquitto`).
2. Salin `mosquitto.conf` dan `hydro.acl` ke folder tersebut; ubah path di `mosquitto.conf`:
   ```
   password_file C:\Program Files\mosquitto\hydro.passwd
   acl_file C:\Program Files\mosquitto\hydro.acl
   persistence_location C:\Program Files\mosquitto\data\
   log_dest file C:\Program Files\mosquitto\mosquitto.log
   ```
3. `mosquitto_passwd -c hydro.passwd backend` lalu `mosquitto_passwd hydro.passwd node`.
4. Jalankan service "Mosquitto Broker" (services.msc) atau `mosquitto -c mosquitto.conf -v`.
5. Buka port 1883 di Windows Firewall khusus profil *Private*.

## Uji cepat

```bash
# Pantau semua pesan
mosquitto_sub -h <ip-server> -u backend -P <pass> -t 'hydro/#' -v
# Minta node mengirim ulang konfigurasi
mosquitto_pub -h <ip-server> -u backend -P <pass> -t hydro/gh1/tandon-01/cmd \
  -q 1 -m '{"v":1,"id":"t1","cmd":"get_config"}'
```

Akun `node` yang mencoba mengirim ke `.../cmd` akan ditolak broker (diuji di docs/pengujian.md, MT-06).

## Broker pengembangan

Untuk mencoba di laptop tanpa Mosquitto: `cd backend && node tools/dev-broker.js`.
Broker ini **tanpa login dan tanpa ACL**, jadi hanya untuk pengembangan/demo.
