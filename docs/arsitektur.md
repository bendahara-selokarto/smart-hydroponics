# Arsitektur Software

## 1. Gambaran sistem

```mermaid
flowchart LR
  subgraph Tandon["Node ESP32 (per tandon)"]
    S[Sensor<br/>pH, EC, DS18B20,<br/>DHT22, ultrasonik,<br/>pelampung] --> C[Task kontrol<br/>HydroCore]
    C --> R[Relay<br/>pompa, aerator]
    C <--> N[Task jaringan<br/>NetLink + Protocol]
    C --- F[(NVS flash<br/>parameter)]
  end
  subgraph Server["Server lokal (PC / Raspberry Pi) di LAN"]
    M[Mosquitto<br/>broker MQTT]
    B[Backend Node.js<br/>bridge MQTT, REST, SSE]
    D[(SQLite)]
    B <--> D
  end
  W[Browser<br/>dashboard]
  N <-- "MQTT/JSON<br/>WiFi LAN" --> M
  M <--> B
  B -- "HTTP + SSE" --> W
  N2[Node ESP32 lain<br/>tandon-02 … n] <-.-> M
```

**Prinsip utama**

1. **Keselamatan di firmware.** Semua keputusan yang melindungi perangkat (dry-run, interlock,
   timeout manual, anti short-cycle, watchdog) dibuat di ESP32. Server hanya *meminta*; node
   memvalidasi dan boleh menolak.
2. **Tidak bergantung internet.** Seluruh komponen berjalan di LAN. Dashboard tidak memuat
   apa pun dari CDN. Jika server/WiFi mati, node tetap menjalankan jadwal pompa & proteksi
   dengan parameter terakhir yang tersimpan di flash.
3. **Multi-node by design.** Identitas node ada di topik (`hydro/<site>/<node>/…`); server
   mendaftarkan node baru otomatis. Tidak ada daftar node yang di-hardcode.
4. **Modul terpisah dan teruji.** Logika kontrol (HydroCore) bebas Arduino sehingga diuji di PC.

## 2. Firmware: pembagian task

```mermaid
flowchart TB
  subgraph core1["ESP32"]
    direction TB
    CT["controlTask (prio 3, 5 Hz)<br/>1. baca sensor (1 Hz)<br/>2. ambil perintah dari antrean<br/>3. Controller.update()<br/>4. set relay<br/>5. deteksi perubahan alarm<br/>6. tulis snapshot"]
    LT["loop() (prio 1)<br/>WiFi/MQTT reconnect<br/>publish telemetry/state/event<br/>terima cmd → validasi → antrean"]
    Q1[[cmdQueue]]
    Q2[[eventQueue]]
    SN[(snapshot + mutex)]
    WDT{{Task watchdog 10 s}}
    LT -- Command --> Q1 --> CT
    CT -- alarm/info --> Q2 --> LT
    CT -- tulis --> SN -- baca --> LT
    WDT -.-> CT
    WDT -.-> LT
  end
```

Task kontrol **tidak pernah menunggu jaringan**: komunikasi antar-task hanya lewat antrean
non-blocking dan snapshot ber-mutex. Jika salah satu task macet > 10 s, watchdog me-reset ESP32;
relay kembali OFF saat boot dan kontrol mulai lagi di mode AUTO.

## 3. Logika keselamatan pompa

```mermaid
stateDiagram-v2
  [*] --> MenungguLevel: boot (pompa OFF)
  MenungguLevel --> Normal: level ≥ restore selama 2 s
  Normal --> DryRun: level < cut ATAU pelampung low<br/>selama 2 s
  DryRun --> Normal: level ≥ restore DAN pelampung OK<br/>selama 10 s
  note right of DryRun
    Pompa dipaksa OFF di AUTO maupun MANUAL.
    Alarm DRY_RUN (critical). Aerator tetap jalan.
  end note
```

Aturan tambahan:
- Sensor ultrasonik rusak + saklar pelampung **tidak** dipakai → dianggap dry-run (fail-safe).
- Sensor ultrasonik rusak + pelampung OK → pompa boleh jalan, alarm `SENSOR_LEVEL`.
- Relay hanya boleh ON lagi setelah `minSwitchSec` sejak OFF; mematikan selalu seketika.
- MANUAL kembali ke AUTO setelah `manualTimeoutMin` tanpa perintah (operator lupa / server mati).
- Setelah reboot selalu mulai di **AUTO** (mode tidak disimpan).

## 4. Alur perintah dari dashboard

```mermaid
sequenceDiagram
  actor O as Operator
  participant W as Dashboard
  participant B as Backend
  participant M as Mosquitto
  participant E as ESP32
  O->>W: klik "Pompa ON"
  W->>B: PUT /api/nodes/gh1/tandon-01/outputs/pump {on:true}
  B->>B: validasi, cek node online, catat di commands
  B->>M: hydro/gh1/tandon-01/cmd {id, cmd:set_output} (QoS1)
  M->>E: cmd
  E->>E: parse + validasi (mode MANUAL?)
  E->>E: antrean → controlTask → interlock → relay
  E->>M: ack {id, ok:true}
  E->>M: state (retained) pump:true
  M->>B: ack, state
  B->>W: HTTP 200 + SSE "state"
  W->>O: saklar berubah, pesan "Perintah dijalankan node"
  Note over B,E: Tanpa ack dalam 5 s → HTTP 504, status "timeout"
```

## 5. Alur data sensor & alarm

```mermaid
sequenceDiagram
  participant E as ESP32
  participant M as Mosquitto
  participant B as Backend
  participant D as SQLite
  participant W as Dashboard
  loop setiap telemetrySec
    E->>M: telemetry
    M->>B: telemetry
    B->>D: INSERT telemetry
    B-->>W: SSE telemetry
  end
  E->>M: event alarm PH_HIGH active
  M->>B: event
  B->>D: INSERT alarms (jika belum terbuka)
  B-->>W: SSE alarm
  E->>M: state (alarms:[…])
  M->>B: state
  B->>D: rekonsiliasi alarm terbuka vs daftar di state
  Note over E,M: Node mati mendadak → broker kirim Last Will status {online:false}
  M->>B: status offline
  B->>D: alarm NODE_OFFLINE
  B-->>W: SSE status + alarm
```

## 6. Struktur repository

```
smart-hydroponics/
├─ firmware/            PlatformIO (ESP32 Arduino)
│  ├─ include/          pins.h (peta GPIO), app_config.h, secrets.example.h
│  ├─ lib/HydroCore/    logika kontrol, setting, konversi sensor (tanpa Arduino, diuji di PC)
│  ├─ lib/Sensors/      driver sensor
│  ├─ lib/Actuators/    relay
│  ├─ lib/Settings/     penyimpanan NVS
│  ├─ lib/Protocol/     JSON MQTT
│  ├─ lib/NetLink/      WiFi + MQTT + reconnect
│  ├─ src/main.cpp      task kontrol & jaringan
│  └─ test/             unit test HydroCore
├─ backend/             Node.js ≥ 22.5 (deps runtime: hanya `mqtt`)
│  ├─ src/              config, db, protocol, mqtt-bridge, api, hub (SSE), app, server
│  ├─ test/             unit + integrasi end-to-end
│  └─ tools/            simulator node, broker dev
├─ frontend/            dashboard HTML/CSS/JS (tanpa build, tanpa CDN)
├─ broker/              konfigurasi Mosquitto + ACL
└─ docs/                dokumentasi
```

## 7. Pengembangan ke greenhouse multi-node

| Kebutuhan | Sudah disiapkan | Langkah lanjut |
|---|---|---|
| Tambah tandon | Topik per node, pendaftaran otomatis, tab per node di dashboard | Flash ESP32 dengan `NODE_ID` baru |
| Banyak greenhouse | Segmen `<site>` di topik | Isi `SITE_ID` per lokasi |
| Keamanan per node | Contoh ACL per-node di `broker/hydro.acl` | Satu akun MQTT per node |
| Volume data | Agregasi bucket, retensi otomatis | Naikkan `telemetrySec`; pindah ke TimescaleDB bila > ~50 node |
| Node jenis lain (dosing pH/EC, kipas, sensor-only) | `cmd` generik, payload berversi | Tambah target `set_output` dan field telemetri baru (naikkan `v` bila tidak kompatibel) |
| Update firmware jarak jauh | `fw` dilaporkan di `status`/`state` | Tambah OTA (ArduinoOTA/HTTP OTA) |
