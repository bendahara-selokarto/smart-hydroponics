# Kontrak Komunikasi MQTT

Versi skema payload: **1** (field `"v": 1` di setiap pesan). Perubahan yang tidak
kompatibel wajib menaikkan versi dan disepakati tim firmware + backend.

Implementasi: firmware `firmware/lib/Protocol`, server `backend/src/protocol.js` + `mqtt-bridge.js`.

## 1. Struktur topik (siap multi-node)

```
hydro/<site>/<node>/<jenis>
```

| Bagian | Aturan | Contoh |
|---|---|---|
| `hydro` | akar tetap (`TOPIC_ROOT`) | `hydro` |
| `<site>` | lokasi/greenhouse, `[A-Za-z0-9_-]{1,32}` | `gh1` |
| `<node>` | satu ESP32/tandon, `[A-Za-z0-9_-]{1,32}` | `tandon-01` |
| `<jenis>` | salah satu tabel di bawah | `telemetry` |

Menambah node = flash ESP32 dengan `NODE_ID` baru. Server mendaftarkan node
otomatis saat pesan pertamanya datang; tidak perlu mengubah server.

| Jenis | Arah | QoS | Retained | Kapan dikirim |
|---|---|---|---|---|
| `telemetry` | node → server | 0 | tidak | tiap `telemetrySec` (default 5 s) |
| `state` | node → server | 0 | **ya** | saat berubah + heartbeat 30 s |
| `event` | node → server | 0 | tidak | alarm muncul/hilang, info, data mentah |
| `status` | node → server | 0 (LWT: 1) | **ya** | `online:true` saat tersambung; `online:false` = **Last Will** dari broker |
| `config` | node → server | 0 | **ya** | saat tersambung & setiap konfigurasi berubah |
| `ack` | node → server | 0 | tidak | jawaban setiap perintah |
| `cmd` | server → node | 1 | tidak | perintah dari dashboard/API |

Catatan QoS: library PubSubClient di ESP32 hanya bisa *publish* QoS 0. Keandalan
dijaga oleh desain: `state` & `config` retained dan dikirim ulang berkala; daftar
alarm aktif ada di `state`, sehingga server tetap benar walau `event` hilang.

## 2. Payload node → server

Semua angka sensor `null` jika sensor tidak valid (lepas/rusak). `ts` = detik epoch
UTC; `0` berarti jam node belum sinkron NTP, server memakai waktu terima.

### telemetry
```json
{"v":1,"ts":1765780000,"seq":812,"up":4060,
 "ph":6.12,"ec":1.734,"tds":867,"wt":24.6,"at":29.8,"rh":68.2,"lvl":78.5,
 "lvl_low":false,"pump":true,"aer":true}
```
| Field | Satuan | Keterangan |
|---|---|---|
| `ph` | – | pH larutan |
| `ec` | mS/cm | EC terkompensasi ke 25 °C |
| `tds` | ppm | `ec × 1000 × tdsFactor` |
| `wt` / `at` | °C | suhu air / udara |
| `rh` | %RH | kelembapan udara |
| `lvl` | % | level tandon (ultrasonik) |
| `lvl_low` | bool | saklar pelampung mendeteksi air di bawah batas aman |
| `pump`, `aer` | bool | keadaan relay **sebenarnya** |
| `seq`, `up` | – | nomor urut & uptime (detik), untuk deteksi paket hilang/reboot |

### state (retained)
```json
{"v":1,"ts":1765780000,"mode":"AUTO","pump":false,"aer":true,
 "pump_req":true,"aer_req":true,"dry_run":true,"interlock":true,
 "alarms":["LEVEL_LOW","DRY_RUN"],"rssi":-61,"fw":"1.0.0","up":4060}
```
`pump_req` = keinginan jadwal/operator; `pump` = hasil setelah interlock.
`interlock:true` = pompa sedang ditahan proteksi (dry-run atau level belum terkonfirmasi setelah boot).

### event
```json
{"v":1,"ts":1765780000,"type":"alarm","code":"DRY_RUN","severity":"critical","active":true,"value":12.4}
{"v":1,"ts":1765780000,"type":"info","msg":"manual timeout, kembali ke AUTO"}
{"v":1,"type":"raw","ph_v":2.153,"ec_v":1.201,"dist_cm":18.4}
```

### status (retained, juga Last Will)
```json
{"v":1,"online":true,"fw":"1.0.0"}
{"v":1,"online":false}
```

### config (retained)
Seluruh parameter (lihat §4), contoh: `{"v":1,"pumpOnSec":900,"pumpOffSec":900,...,"useFloatSwitch":true}`

### ack
```json
{"v":1,"id":"5f2c9a01b7d34e10","ok":true,"err":null}
{"v":1,"id":"5f2c9a01b7d34e10","ok":false,"err":"not in MANUAL mode"}
{"v":1,"id":"5f2c9a01b7d34e10","ok":true,"err":"pump interlocked (dry-run)"}
```
`ok:true` dengan `err` terisi = diterima dengan peringatan.

## 3. Perintah server → node (`cmd`)

Selalu berisi `"v":1` dan `"id"` unik (≤ 39 karakter) yang dikembalikan di `ack`.

| `cmd` | Field tambahan | Efek |
|---|---|---|
| `set_mode` | `mode`: `"AUTO"` \| `"MANUAL"` | Ganti mode. Masuk MANUAL mempertahankan keadaan relay saat itu. |
| `set_output` | `target`: `"pump"` \| `"aerator"`, `on`: bool | Hanya di MANUAL. Interlock dry-run **tetap** berlaku. |
| `set_config` | `config`: objek parsial | Validasi di node, simpan ke flash (NVS), kirim ulang `config`. |
| `get_config` | – | Node mengirim ulang `config`. |
| `get_state` | – | Node mengirim ulang `state`. |
| `get_raw` | – | Node mengirim `event` `type:"raw"` (tegangan pH/EC, jarak cm) untuk kalibrasi. |
| `reset_config` | – | Kembali ke parameter bawaan firmware. |
| `reboot` | – | Restart ESP32 (relay OFF saat restart, lalu kontrol lokal jalan lagi). |

Contoh:
```json
{"v":1,"id":"a1","cmd":"set_output","target":"pump","on":true}
{"v":1,"id":"a2","cmd":"set_config","config":{"phMin":5.8,"phMax":6.3,"pumpOnSec":600}}
```

Pesan error `ack` dari node: `invalid json`, `unknown cmd`, `mode must be AUTO|MANUAL`,
`target must be pump|aerator`, `on must be boolean`, `config object required`,
`config value must be number`, `config value must be uint16`, `not in MANUAL mode`, `busy`,
serta nama aturan validasi: `ph range`, `ec range`, `water temp range`, `air temp range`,
`humidity range`, `level cut/restore`, `level warn`, `tank geometry`, `telemetry interval`, dll.

## 4. Parameter konfigurasi

| Nama | Tipe | Rentang | Default | Arti |
|---|---|---|---|---|
| `pumpOnSec` / `pumpOffSec` | int | 0–43200 | 900 / 900 | Siklus pompa mode AUTO. `on=0` mati terus; `off=0` nyala terus |
| `aeratorOnSec` / `aeratorOffSec` | int | 0–43200 | 1 / 0 | Siklus aerator (default nyala terus) |
| `phMin` < `phMax` | num | 0–14 | 5.5 / 6.5 | Batas alarm pH |
| `ecMin` < `ecMax` | num | 0–10 | 1.2 / 2.4 | Batas alarm EC (mS/cm) |
| `wtMin` < `wtMax` | num | 0–50 | 18 / 28 | Batas alarm suhu air |
| `atMax` | num | 0–60 | 35 | Alarm suhu udara |
| `rhMax` | num | 0–100 | 90 | Alarm kelembapan |
| `levelWarnPct` | num | ≥ cut, ≤ 100 | 30 | Alarm level rendah |
| `levelCutPct` | num | 5–95, < restore | 15 | **Pompa diputus** di bawah nilai ini |
| `levelRestorePct` | num | ≤ 95 | 25 | Pompa boleh jalan lagi (histeresis) |
| `useFloatSwitch` | bool | – | true | Saklar pelampung sebagai proteksi redundan |
| `alarmDelaySec` | int | 0–3600 | 10 | Kondisi harus bertahan sebelum alarm muncul/hilang |
| `manualTimeoutMin` | int | 0–1440 | 60 | MANUAL kembali ke AUTO tanpa perintah (0 = tidak) |
| `minSwitchSec` | int | 0–600 | 5 | Jeda minimum sebelum relay ON lagi |
| `telemetrySec` | int | 1–3600 | 5 | Interval telemetri |
| `phSlope`, `phOffset` | num | – | -5.70 / 21.34 | Kalibrasi pH = slope·V + offset |
| `ecK` | num | 0–10 | 1.0 | Faktor kalibrasi EC |
| `tdsFactor` | num | 0–1 | 0.5 | Konversi EC→TDS |
| `tankEmptyCm` > `tankFullCm`+5 | num | 2–400 | 50 / 10 | Jarak sensor ultrasonik saat kosong / penuh |

## 5. Kode alarm

| Kode | Tingkat | Sumber | Arti |
|---|---|---|---|
| `PH_LOW` / `PH_HIGH` | warning | node | pH di luar batas |
| `EC_LOW` / `EC_HIGH` | warning | node | EC di luar batas |
| `WTEMP_LOW` / `WTEMP_HIGH` | warning | node | Suhu air di luar batas |
| `ATEMP_HIGH` | warning | node | Suhu udara tinggi |
| `HUM_HIGH` | warning | node | Kelembapan tinggi |
| `LEVEL_LOW` | warning | node | Level di bawah `levelWarnPct` / pelampung low |
| `DRY_RUN` | **critical** | node | Pompa diputus karena air kurang |
| `SENSOR_PH`, `SENSOR_EC`, `SENSOR_WTEMP`, `SENSOR_AIR` | warning | node | Sensor tidak terbaca |
| `SENSOR_LEVEL` | **critical** | node | Sensor level tidak terbaca |
| `NODE_OFFLINE` | **critical** | server | Last Will diterima atau node diam > `NODE_STALE_SEC` |

## 6. Reconnect & offline

- **Node:** WiFi dan MQTT dicoba ulang dengan *exponential backoff* (WiFi 2→60 s, MQTT 2→30 s).
  Setelah tersambung ulang node mengirim `status`, `config`, dan `state`. Kontrol & proteksi
  berjalan di task terpisah dan **tidak terpengaruh** putusnya jaringan.
- **Server:** klien mqtt.js reconnect tiap 2 s; pesan retained memulihkan keadaan semua node.
  Pesan retained tidak dianggap bukti node hidup (hanya pesan *live* yang memperbarui `last_seen`).
- **Broker:** `persistence true` menyimpan pesan retained saat restart.
