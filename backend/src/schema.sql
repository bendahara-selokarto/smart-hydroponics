-- Struktur database Smart Hydroponics (SQLite). Semua waktu dalam milidetik epoch UTC.
-- Dokumentasi: docs/database.md

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);

-- Satu baris per node ESP32. id = "<site>/<node>" sesuai topik MQTT.
CREATE TABLE IF NOT EXISTS nodes (
  id          TEXT PRIMARY KEY,
  site        TEXT NOT NULL,
  node        TEXT NOT NULL,
  name        TEXT,                       -- nama tampilan (opsional, dari dashboard)
  online      INTEGER NOT NULL DEFAULT 0,
  fw          TEXT,
  last_seen   INTEGER,
  state_json  TEXT,                       -- payload state terakhir
  config_json TEXT,                       -- payload config terakhir (dilaporkan node)
  created_at  INTEGER NOT NULL
);

-- Histori sensor. NULL = sensor tidak valid saat itu.
CREATE TABLE IF NOT EXISTS telemetry (
  node_id  TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  ts       INTEGER NOT NULL,
  seq      INTEGER,
  ph       REAL,
  ec       REAL,     -- mS/cm @25°C
  tds      REAL,     -- ppm
  wt       REAL,     -- suhu air °C
  at       REAL,     -- suhu udara °C
  rh       REAL,     -- kelembapan %RH
  lvl      REAL,     -- level tandon %
  lvl_low  INTEGER,  -- saklar pelampung low
  pump     INTEGER,
  aer      INTEGER
);
CREATE INDEX IF NOT EXISTS idx_telemetry_node_ts ON telemetry(node_id, ts);

-- Alarm: satu baris per kejadian (raised -> cleared). acked_at diisi operator.
CREATE TABLE IF NOT EXISTS alarms (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id     TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  severity    TEXT NOT NULL,             -- critical | warning
  value       REAL,
  raised_at   INTEGER NOT NULL,
  cleared_at  INTEGER,
  acked_at    INTEGER,
  acked_by    TEXT
);
CREATE INDEX IF NOT EXISTS idx_alarms_open ON alarms(node_id, code, cleared_at);
CREATE INDEX IF NOT EXISTS idx_alarms_raised ON alarms(raised_at);

-- Log kejadian umum (info node, koneksi, audit).
CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id   TEXT,
  ts        INTEGER NOT NULL,
  type      TEXT NOT NULL,
  message   TEXT,
  data_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);

-- Audit perintah dari dashboard/API ke node.
CREATE TABLE IF NOT EXISTS commands (
  id          TEXT PRIMARY KEY,
  node_id     TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  cmd         TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status      TEXT NOT NULL,             -- sent | ok | error | timeout
  error       TEXT,
  source      TEXT,
  created_at  INTEGER NOT NULL,
  acked_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_commands_node ON commands(node_id, created_at);
