# Firmware ESP32

Platform: PlatformIO, `espressif32@6.9.0` (Arduino-ESP32 2.0.x), board `esp32dev`.
Hasil build terverifikasi: RAM 14,5 %, Flash 61,9 % (lihat docs/pengujian.md).

## Peta GPIO — DRAFT, menunggu persetujuan tim hardware

Didefinisikan **hanya** di `firmware/include/pins.h`. Sesuai ketentuan proyek, jangan diubah
tanpa persetujuan tim hardware.

| Fungsi | GPIO | Catatan |
|---|---|---|
| Sensor pH (analog) | 34 | ADC1, input-only |
| Sensor EC/TDS (analog) | 35 | ADC1, input-only |
| DS18B20 suhu air | 4 | OneWire, pull-up 4k7 ke 3V3 |
| DHT22 suhu & RH udara | 16 | |
| Ultrasonik JSN-SR04T TRIG | 17 | |
| Ultrasonik ECHO | 18 | Pembagi tegangan bila modul 5 V |
| Saklar pelampung bawah | 19 | INPUT_PULLUP; terbuka = air rendah |
| Relay pompa sirkulasi | 26 | aktif-LOW (`RELAY_ACTIVE_LEVEL`) |
| Relay aerator | 27 | aktif-LOW |
| LED status | 2 | nyala = normal, kedip cepat = alarm kritis |

Disetujui oleh: ______________________  Tanggal: ____________

## Modul

### HydroCore (`lib/HydroCore`) — logika inti, tanpa Arduino
| File | Tanggung jawab |
|---|---|
| `hydro_types.h` | `SensorData` (NAN = sensor tidak valid), `Mode`, `Output`, kode alarm |
| `hydro_settings.*` | Struktur `Settings`, nilai default, `validateSettings()` (aturan rentang) |
| `hydro_convert.*` | Tegangan→pH, tegangan+suhu→EC (kompensasi 2 %/°C), EC→TDS, jarak→level %, median |
| `hydro_controller.*` | `Controller`: jadwal AUTO, perintah MANUAL, dry-run + histeresis, konfirmasi level saat boot, anti short-cycle, timeout manual, debounce alarm |

`Controller::update(nowMs, data, settings)` dipanggil 5 Hz. Semua timer memakai selisih
`uint32_t` sehingga aman terhadap overflow `millis()` (±49,7 hari) — diuji `test_millis_wraparound`.

### Sensors (`lib/Sensors`)
Membaca semua sensor ~1 Hz. ADC memakai `analogReadMilliVolts` (kalibrasi eFuse) + median 15 sampel.
DS18B20 dibaca asinkron (tidak memblokir 750 ms). DHT22 maksimal 0,5 Hz. Sensor dinyatakan rusak
(nilai `NAN`) setelah 3 kegagalan berturut-turut; nilai mentah (V, cm) disimpan untuk kalibrasi.

### Actuators (`lib/Actuators`)
Kelas `Relay`. Pin di-set ke level OFF **sebelum** dijadikan output agar relay tidak berkedip saat boot.

### Settings (`lib/Settings`)
`SettingsStore` menyimpan `Settings` sebagai blob di NVS (namespace `hydro`). Saat load, blob
divalidasi; jika ukuran/versi/isi tidak valid → pakai default dan kirim event info.

### Protocol (`lib/Protocol`)
Encode/decode JSON (ArduinoJson 7) sesuai `docs/mqtt-api.md`. `parseCommand` menggabungkan
`set_config` parsial dengan setting saat ini lalu memvalidasi seluruhnya.

### NetLink (`lib/NetLink`)
WiFi STA + PubSubClient. Reconnect *exponential backoff*; socket timeout 3 s agar tidak memicu
watchdog; Last Will `status {online:false}` retained; subscribe `…/cmd` QoS 1.

### main.cpp
- `controlTask` (core 1, prioritas 3): satu-satunya pemilik relay & setting.
- `loop()`: jaringan, publish, menerima perintah. Perintah yang mengubah keadaan diteruskan lewat
  `cmdQueue`; perintah baca (`get_*`) dijawab langsung dari snapshot.
- Task watchdog 10 s mengawasi kedua task.

## Konfigurasi build

1. `cp include/secrets.example.h include/secrets.h` lalu isi WiFi, IP broker, akun MQTT.
2. Per node, atur `SITE_ID` dan `NODE_ID` di `secrets.h` (contoh `gh1` / `tandon-02`).
3. Build & upload:
   ```bash
   pio run -e esp32dev -t upload
   pio device monitor
   ```
4. Unit test logika di PC: `pio test -e native` atau `bash test/host/run_tests.sh` (cukup g++).

> Windows: jika build gagal dengan `CreateProcess: No such file or directory`, path folder
> PlatformIO terlalu panjang (batas baris perintah 32K). Gunakan lokasi default `~/.platformio`.

## Kalibrasi sensor

**pH (dua titik, buffer 6,86 dan 4,01):**
1. Celup probe di buffer 6,86, tunggu 1 menit. Kirim `{"cmd":"get_raw"}` (atau tombol di API) dan
   catat `ph_v` → V1.
2. Bilas, celup di buffer 4,01, catat V2.
3. `phSlope = (6.86 − 4.01) / (V1 − V2)`, `phOffset = 6.86 − phSlope × V1`.
4. Simpan lewat dashboard → Pengaturan → Kalibrasi sensor.

**EC:** celup di larutan standar 1,413 mS/cm (25 °C). `ecK_baru = ecK_lama × 1.413 / EC_terbaca`.

**Level:** ukur `dist_cm` (dari `get_raw`) saat tandon kosong → `tankEmptyCm`, saat penuh → `tankFullCm`.
Pasang saklar pelampung sedikit di atas level `levelCutPct` sebagai proteksi cadangan.

## Perilaku saat gangguan

| Gangguan | Perilaku node |
|---|---|
| WiFi putus / server mati / broker mati | Kontrol lokal berjalan normal dengan parameter di flash; reconnect otomatis |
| Mode MANUAL lalu server mati | Kembali ke AUTO setelah `manualTimeoutMin` |
| Sensor level rusak | Lihat aturan dry-run di docs/arsitektur.md §3 |
| Sensor lain rusak | Nilai `null`, alarm `SENSOR_*`; pompa/aerator tetap mengikuti jadwal |
| Firmware macet | Watchdog reset ≤ 10 s; relay OFF, lalu mulai lagi di AUTO |
| Listrik padam | Saat menyala: relay OFF, pompa menunggu level terkonfirmasi aman (2 s) + `minSwitchSec` |
| Setting di flash rusak | Pakai default yang aman + event info |
