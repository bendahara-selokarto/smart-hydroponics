# Struktur Database

SQLite (modul bawaan Node.js `node:sqlite`, tanpa server database terpisah), mode WAL.
File default: `backend/data/hydro.db`. Skema: `backend/src/schema.sql`. Akses: `backend/src/db.js`.
Semua waktu dalam **milidetik epoch UTC**.

```mermaid
erDiagram
  nodes ||--o{ telemetry : "mengirim"
  nodes ||--o{ alarms : "memiliki"
  nodes ||--o{ commands : "menerima"
  nodes ||--o{ events : "mencatat"
  nodes {
    TEXT id PK "site/node"
    TEXT site
    TEXT node
    TEXT name
    INTEGER online
    TEXT fw
    INTEGER last_seen
    TEXT state_json
    TEXT config_json
    INTEGER created_at
  }
  telemetry {
    TEXT node_id FK
    INTEGER ts
    INTEGER seq
    REAL ph
    REAL ec
    REAL tds
    REAL wt
    REAL at
    REAL rh
    REAL lvl
    INTEGER lvl_low
    INTEGER pump
    INTEGER aer
  }
  alarms {
    INTEGER id PK
    TEXT node_id FK
    TEXT code
    TEXT severity
    REAL value
    INTEGER raised_at
    INTEGER cleared_at
    INTEGER acked_at
    TEXT acked_by
  }
  commands {
    TEXT id PK
    TEXT node_id FK
    TEXT cmd
    TEXT payload_json
    TEXT status
    TEXT error
    TEXT source
    INTEGER created_at
    INTEGER acked_at
  }
  events {
    INTEGER id PK
    TEXT node_id
    INTEGER ts
    TEXT type
    TEXT message
    TEXT data_json
  }
```

## Tabel

| Tabel | Isi | Catatan |
|---|---|---|
| `nodes` | Satu baris per ESP32. `id` = `"<site>/<node>"` sesuai topik MQTT | Dibuat otomatis saat pesan pertama. `state_json`/`config_json` = payload terakhir |
| `telemetry` | Histori sensor | `NULL` = sensor tidak valid saat itu. Indeks `(node_id, ts)` |
| `alarms` | Satu baris per **kejadian** alarm (muncul → selesai) | Alarm terbuka = `cleared_at IS NULL`; tidak pernah ada dua baris terbuka untuk kode yang sama di satu node |
| `commands` | Audit setiap perintah dari dashboard/API | `status`: `sent` → `ok`/`error`/`timeout` |
| `events` | Log umum: online/offline, alarm, perintah, info node | |
| `schema_version` | Versi skema (saat ini 1) | Untuk migrasi di masa depan |

## Volume & retensi

Satu node dengan interval 5 s ≈ 17.280 baris/hari ≈ ~1,5 MB/hari. Retensi default
`RETENTION_DAYS=180` (telemetri, event, dan alarm yang sudah selesai dihapus otomatis tiap 6 jam).
Untuk greenhouse puluhan node, naikkan `telemetrySec` ke 15–30 s atau turunkan retensi.

## Pencadangan

Selama backend berjalan (WAL), cadangkan dengan perintah online:
```bash
sqlite3 backend/data/hydro.db ".backup 'hydro-$(date +%F).db'"
```
atau hentikan backend lalu salin `hydro.db` (beserta `-wal`/`-shm` jika ada).

## Migrasi ke database server

Seluruh query ada di `db.js` (satu modul). Jika kelak dibutuhkan PostgreSQL/TimescaleDB untuk
skala besar, cukup implementasi ulang modul ini dengan antarmuka fungsi yang sama.
