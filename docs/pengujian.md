# Test Case & Laporan Pengujian

Tanggal laporan: 15 Desember 2026. Lingkungan: Windows 11, Node.js 24.11, g++ 16.2 (MinGW),
PlatformIO 6 + espressif32 6.9.0.

## Ringkasan

| Tingkat | Jumlah | Lulus | Gagal | Belum diuji |
|---|---|---|---|---|
| Unit test firmware (HydroCore) | 24 | 24 | 0 | 0 |
| Build firmware ESP32 | 1 | 1 | 0 | 0 |
| Unit test backend | 9 | 9 | 0 | 0 |
| Uji integrasi end-to-end (broker + backend + node simulator) | 9 | 9 | 0 | 0 |
| Uji dengan perangkat keras (HT) | 12 | – | – | 12 (menunggu perangkat & persetujuan GPIO) |
| Uji manual sistem (MT) | 7 | – | – | 7 (dijalankan saat integrasi dengan Mosquitto) |

Cara menjalankan ulang:
```bash
cd firmware && pio test -e native        # atau: bash test/host/run_tests.sh
cd firmware && pio run -e esp32dev
cd backend  && npm test
```

## 1. Unit test firmware — `firmware/test/test_hydrocore`

| ID | Test | Yang dibuktikan | Hasil |
|---|---|---|---|
| UT-F01 | `test_default_settings_valid` | Setting bawaan lolos validasi | Lulus |
| UT-F02 | `test_settings_reject_bad_level_hysteresis` | cut ≥ restore ditolak | Lulus |
| UT-F03 | `test_settings_reject_ph_inverted` | phMin > phMax ditolak | Lulus |
| UT-F04 | `test_settings_reject_nan` | Nilai NaN ditolak | Lulus |
| UT-F05 | `test_level_conversion` | Jarak→level 0/50/100 %, di luar rentang = invalid | Lulus |
| UT-F06 | `test_ph_conversion_and_fault` | Kalibrasi pH; tegangan rail (probe lepas) = invalid | Lulus |
| UT-F07 | `test_ec_temperature_compensation` | Kompensasi suhu EC, konversi TDS | Lulus |
| UT-F08 | `test_median` | Filter median membuang lonjakan | Lulus |
| UT-F09 | `test_boot_starts_auto_pump_off_until_level_confirmed` | Boot: mode AUTO, pompa OFF sampai level aman terkonfirmasi | Lulus |
| UT-F10 | `test_auto_pump_cycle` | Siklus ON/OFF pompa mode AUTO | Lulus |
| UT-F11 | `test_pump_continuous_when_off_zero` | `pumpOffSec=0` = nyala terus | Lulus |
| UT-F12 | `test_dry_run_trips_on_low_level` | Level < cut 2 s → pompa OFF, alarm DRY_RUN, aerator tetap | Lulus |
| UT-F13 | `test_dry_run_trips_on_float_switch_even_if_ultrasonic_ok` | Saklar pelampung memutus pompa meski ultrasonik normal | Lulus |
| UT-F14 | `test_dry_run_hysteresis_and_restore_delay` | Tetap trip di zona histeresis; pulih setelah ≥ restore 10 s | Lulus |
| UT-F15 | `test_level_sensor_fault_without_float_switch_is_failsafe` | Sensor level rusak tanpa pelampung → pompa OFF | Lulus |
| UT-F16 | `test_level_sensor_fault_with_float_switch_keeps_running` | Sensor rusak + pelampung OK → jalan + alarm SENSOR_LEVEL | Lulus |
| UT-F17 | `test_manual_rejected_in_auto` | Perintah manual ditolak di AUTO | Lulus |
| UT-F18 | `test_manual_control_and_interlock` | Manual ON/OFF; interlock dry-run tetap berlaku di MANUAL | Lulus |
| UT-F19 | `test_manual_timeout_reverts_to_auto` | MANUAL → AUTO setelah timeout, event sekali | Lulus |
| UT-F20 | `test_anti_short_cycle` | Relay tidak ON lagi sebelum `minSwitchSec` | Lulus |
| UT-F21 | `test_alarm_debounce` | Alarm muncul & hilang hanya setelah `alarmDelaySec` | Lulus |
| UT-F22 | `test_sensor_fault_alarm` | Sensor invalid → alarm SENSOR_*, bukan alarm nilai | Lulus |
| UT-F23 | `test_millis_wraparound` | Benar saat `millis()` overflow (hari ke-49,7) | Lulus |
| UT-F24 | `test_alarm_names` | Nama & tingkat kode alarm sesuai kontrak | Lulus |

Hasil `pio test -e native`: **24 test cases: 24 succeeded**.

**Build ESP32** (`pio run -e esp32dev`): SUCCESS, RAM 47.640 B (14,5 %), Flash 811.545 B (61,9 %).
Tanpa warning dari kode proyek (hanya peringatan sengaja "secrets.h tidak ditemukan" dan warning
bawaan library OneWire).

## 2. Unit test backend — `backend/test/*.test.js`

| ID | Yang diuji | Hasil |
|---|---|---|
| UT-B01 | Parsing topik: valid diterima; akar salah, segmen berlebih, karakter ilegal, `cmd` ditolak | Lulus |
| UT-B02 | Validasi perintah (mode, target, tipe `on`, perintah tak dikenal) | Lulus |
| UT-B03 | Validasi konfigurasi: tipe, integer, rentang, field tak dikenal, relasi min<max dengan nilai saat ini | Lulus |
| UT-B04 | Timestamp: jam node belum sinkron / meleset → waktu server | Lulus |
| UT-B05 | Pemilihan bucket grafik ≤ 600 titik | Lulus |
| UT-D01 | Simpan & agregasi telemetri; sensor null tetap null | Lulus |
| UT-D02 | Siklus alarm: raise idempoten, ack, clear, kejadian baru | Lulus |
| UT-D03 | Retensi hanya menghapus data lama | Lulus |
| UT-D04 | Pesan retained tidak dihitung "terlihat"; node online tanpa `last_seen` terdeteksi stale | Lulus |

## 3. Uji integrasi end-to-end — `backend/test/integration.test.js`

Broker MQTT nyata (aedes, in-process) + backend lengkap + simulator node dengan protokol identik firmware.

| ID | Skenario | Kriteria lulus | Hasil |
|---|---|---|---|
| IT-01 | Node baru tersambung | Terdaftar otomatis, online, config & semua 7 besaran terbaca | Lulus |
| IT-02 | Penyimpanan histori | Titik histori tersedia; ekspor CSV berheader benar | Lulus |
| IT-03 | Real-time | Event `telemetry` diterima lewat SSE | Lulus |
| IT-04 | Kontrol manual | Di AUTO ditolak 422; MANUAL diterima; aerator OFF terlihat di state; semua perintah tercatat hasilnya | Lulus |
| IT-05 | Setpoint | phMin > phMax ditolak 400 oleh server; nilai valid diterapkan node dan tersimpan | Lulus |
| IT-06 | Alarm | Alarm dari node tercatat, bisa di-ack, hilang setelah kondisi normal | Lulus |
| IT-07 | Input buruk | 404/400/405 sesuai; path traversal ditolak; dashboard tersaji di `/` | Lulus |
| IT-08 | **Reconnect** | Broker dimatikan 1,5 s lalu hidup lagi → backend & node tersambung ulang otomatis, telemetri mengalir lagi | Lulus |
| IT-09 | **Node mati mendadak** | Koneksi diputus paksa → Last Will → node offline + alarm NODE_OFFLINE kritis; perintah ditolak 409 | Lulus |

Hasil `npm test`: **tests 18, pass 18, fail 0**.

Temuan saat pengujian: broker uji aedes 2.1.0 kadang tidak meneruskan pesan *retained* yang
dikirim ulang oleh klien yang baru saja menerima pesan QoS 1. Backend dibuat tidak bergantung pada
perilaku itu (ack `set_config` OK langsung memperbarui konfigurasi). Perilaku ini perlu dikonfirmasi
tidak terjadi di Mosquitto pada MT-03.

## 4. Uji dengan perangkat keras — BELUM DIJALANKAN

Prasyarat: GPIO disetujui tim hardware, sensor & relay terpasang di papan uji, tandon berisi air.

| ID | Skenario | Langkah | Kriteria lulus | Hasil |
|---|---|---|---|---|
| HT-01 | Relay saat boot | Cabut-pasang daya ESP32, amati relay/LED modul relay | Relay tidak pernah "klik" ON saat boot | |
| HT-02 | Pembacaan pH | Probe di buffer 4,01 / 6,86 / 9,18 setelah kalibrasi | Error ≤ ±0,1 pH | |
| HT-03 | Pembacaan EC | Larutan standar 1,413 mS/cm | Error ≤ ±5 % | |
| HT-04 | Suhu air & udara | Bandingkan dengan termometer acuan | Error ≤ ±0,5 °C (air), ±1 °C (udara) | |
| HT-05 | Level ultrasonik | Ukur di 3 ketinggian air dengan penggaris | Error ≤ ±3 % | |
| HT-06 | Sensor dicabut | Cabut masing-masing sensor saat berjalan | Nilai `null` + alarm SENSOR_* dalam ≤ 15 s; tidak reboot | |
| HT-07 | **Dry-run (ultrasonik)** | Kuras tandon di bawah `levelCutPct` dengan pompa ON | Pompa OFF ≤ 3 s, alarm DRY_RUN; pulih setelah diisi ≥ restore +10 s | |
| HT-08 | **Dry-run (pelampung)** | Angkat/turunkan pelampung manual | Pompa OFF ≤ 3 s walau ultrasonik normal | |
| HT-09 | **Kontrol tanpa jaringan** | Matikan router WiFi 30 menit | Jadwal pompa & proteksi tetap jalan (amati relay); data tersambung lagi setelah router hidup | |
| HT-10 | Server mati saat MANUAL | Mode MANUAL, pompa ON, matikan server | Kembali AUTO setelah `manualTimeoutMin` | |
| HT-11 | Watchdog | Firmware uji khusus dengan loop tak berujung di task jaringan | Reset ≤ 10 s, relay OFF lalu kontrol lanjut | |
| HT-12 | Ketahanan 72 jam | Operasi normal 3 hari | Tidak ada reboot tak terduga (`up` terus naik), `seq` tanpa lompatan besar | |

## 5. Uji manual sistem — dijalankan saat integrasi dengan Mosquitto

| ID | Skenario | Kriteria lulus | Hasil |
|---|---|---|---|
| MT-01 | Instal dari nol mengikuti docs/instalasi.md | Dashboard tampil di perangkat lain di LAN | |
| MT-02 | Dashboard di ponsel (Chrome Android) | Semua bagian terbaca tanpa scroll horizontal | |
| MT-03 | Ubah setpoint dari dashboard | Nilai baru tampil di form & di `mosquitto_sub …/config` | |
| MT-04 | 3 node bersamaan | Tiap node punya tab sendiri, data tidak tertukar | |
| MT-05 | Restart server saat node berjalan | Dashboard pulih; histori tidak hilang; node tidak dianggap offline palsu | |
| MT-06 | ACL broker | Akun `node` mencoba publish ke `…/cmd` | Ditolak broker | |
| MT-07 | Token API | `API_TOKEN` diisi; kontrol tanpa token | 401, dashboard meminta token | |

Verifikasi visual dashboard (screenshot desktop 1300 px dan lebar 500 px, simulator 3 node + `--drain`)
sudah dilakukan saat pengembangan: tata letak responsif, dry-run terlihat (air merah, pompa "ditahan
proteksi dry-run", titik tab merah).
