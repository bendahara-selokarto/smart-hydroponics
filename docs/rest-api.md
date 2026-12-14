# REST API & Real-time Stream

Base URL: `http://<ip-server>:8080`. Semua body/response JSON (UTF-8). Waktu = milidetik epoch UTC.
Implementasi: `backend/src/api.js`.

## Otentikasi

Jika `API_TOKEN` diisi di `backend/.env`, semua operasi **tulis** (ditandai ✎) wajib header:
```
Authorization: Bearer <API_TOKEN>
```
Tanpa token → `401 {"error":"unauthorized"}`. Operasi baca tidak memerlukan token (asumsi LAN tertutup).
Header opsional `X-Client: <nama>` dicatat sebagai sumber perintah di tabel `commands`.

## Format error

```json
{"error": "pesan singkat"}
```
| Kode | Arti |
|---|---|
| 400 | Input tidak valid (pesan menyebut field-nya) |
| 401 | Token salah/tidak ada |
| 404 | Node/alarm/rute tidak ditemukan |
| 405 | Metode tidak didukung di rute itu |
| 409 | Node offline — perintah tidak dikirim (kirim `"force": true` untuk tetap mengirim) |
| 413 | Body > 64 KiB |
| 422 | Node menolak perintah (`err` berisi alasan dari node) |
| 504 | Node tidak mengirim `ack` dalam `COMMAND_TIMEOUT_MS` |

## Endpoint

### `GET /api/health`
`{"ok":true,"broker":true,"clients":2,"time":1765780000000}` — `broker` = backend tersambung ke Mosquitto.

### `GET /api/nodes`
Daftar semua node:
```json
[{"id":"gh1/tandon-01","site":"gh1","node":"tandon-01","name":null,"online":true,"fw":"1.0.0",
  "lastSeen":1765780000000,
  "state":{"mode":"AUTO","pump":true,"aer":true,"dry_run":false,"alarms":[], "...":"..."},
  "config":{"phMin":5.5,"...":"..."},
  "latest":{"ts":1765780000000,"ph":6.1,"ec":1.73,"tds":867,"wt":24.6,"at":29.8,"rh":68.2,"lvl":78.5,"lvl_low":0,"pump":1,"aer":1},
  "openAlarms":[]}]
```

### `GET /api/nodes/:site/:node`
Satu node (bentuk sama). 404 jika belum pernah terlihat.

### ✎ `PATCH /api/nodes/:site/:node`
`{"name":"Tandon selada A"}` — nama tampilan di dashboard.

### `GET /api/nodes/:site/:node/telemetry?from=&to=&bucket=`
Histori teragregasi (rata-rata per bucket). Default: 24 jam terakhir, bucket dipilih otomatis
agar ≤ ~600 titik (5 s, 30 s, 1 mnt, 5 mnt, … 1 hari).
```json
{"nodeId":"gh1/tandon-01","from":...,"to":...,"bucket":30,
 "points":[{"ts":...,"ph":6.1,"ec":1.7,"tds":850,"wt":24.5,"at":29.7,"rh":68,"lvl":78,"pump":1,"aer":1,"n":6}]}
```
`pump`/`aer` = 1 jika menyala kapan pun dalam bucket. `n` = jumlah sampel.

### `GET /api/nodes/:site/:node/telemetry.csv?from=&to=`
Data mentah sebagai file CSV (kolom `time_iso,ts,ph,ec,tds,wt,at,rh,lvl,lvl_low,pump,aer`).

### `GET /api/nodes/:site/:node/commands`
50 perintah terakhir beserta status (`sent|ok|error|timeout`), sumber, dan waktu ack.

### ✎ `PUT /api/nodes/:site/:node/mode`
`{"mode":"MANUAL"}` → `200 {"id":"…","status":"ok","ok":true,"err":null}`

### ✎ `PUT /api/nodes/:site/:node/outputs/:target`
`:target` = `pump` | `aerator`; body `{"on":true}`. Di mode AUTO → `422` (`not in MANUAL mode`).
Pompa saat dry-run → `200` dengan `err:"pump interlocked (dry-run)"` (diterima, ditahan proteksi).

### ✎ `PUT /api/nodes/:site/:node/config`
Body = perubahan parsial, mis. `{"phMin":5.8,"phMax":6.3}`. Divalidasi di server (tipe, rentang,
relasi min<max dengan nilai saat ini) **dan** di node. Nilai yang ditolak node → `422`.

### ✎ `POST /api/nodes/:site/:node/commands`
Perintah generik sesuai `docs/mqtt-api.md` §3, mis. `{"cmd":"get_raw"}`, `{"cmd":"reboot"}`.

### `GET /api/alarms?node=&active=1&limit=`
Alarm terbaru (yang masih aktif diurutkan pertama).
```json
[{"id":12,"node_id":"gh1/tandon-01","code":"DRY_RUN","severity":"critical","value":12.4,
  "raised_at":...,"cleared_at":null,"acked_at":null,"acked_by":null}]
```

### ✎ `POST /api/alarms/:id/ack`
`{"by":"budi"}` — tandai alarm sudah diketahui operator (alarm tetap aktif sampai kondisi normal).

### `GET /api/events?node=&limit=`
Log kejadian: online/offline, alarm, perintah, info dari node.

### `GET /api/stream` — Server-Sent Events
Stream real-time untuk dashboard. Event:

| `event:` | `data` |
|---|---|
| `telemetry` | `{"nodeId":…, "ts":…, "ph":…, …}` |
| `state` | `{"nodeId":…, "state":{…}}` |
| `status` | `{"nodeId":…, "online":true}` |
| `config` | `{"nodeId":…, "config":{…}}` |
| `alarm` | baris alarm (raised/cleared/acked) |
| `ack`, `event` | pesan node apa adanya + `nodeId` |
| `broker` | `{"connected":false}` saat backend putus dari Mosquitto |

Contoh: `curl -N http://localhost:8080/api/stream`
