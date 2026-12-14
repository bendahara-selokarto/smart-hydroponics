// Modul database — SQLite bawaan Node (node:sqlite). Semua query terpusat di sini.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql'), 'utf8');
const SCHEMA_VERSION = 1;

const TELEMETRY_FIELDS = ['ph', 'ec', 'tds', 'wt', 'at', 'rh', 'lvl'];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const bool = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : null);
const parse = (s) => (s ? JSON.parse(s) : null);

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const v = db.prepare('SELECT version FROM schema_version').get();
  if (!v) db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(SCHEMA_VERSION);

  const st = {
    ensureNode: db.prepare('INSERT OR IGNORE INTO nodes (id, site, node, created_at) VALUES (:id, :site, :node, :now)'),
    markSeen: db.prepare('UPDATE nodes SET last_seen = :now WHERE id = :id'),
    setOnline: db.prepare('UPDATE nodes SET online = :online, fw = COALESCE(:fw, fw) WHERE id = :id'),
    setState: db.prepare('UPDATE nodes SET state_json = :json, fw = COALESCE(:fw, fw) WHERE id = :id'),
    setConfig: db.prepare('UPDATE nodes SET config_json = :json WHERE id = :id'),
    setName: db.prepare('UPDATE nodes SET name = :name WHERE id = :id'),
    getNode: db.prepare('SELECT * FROM nodes WHERE id = ?'),
    listNodes: db.prepare('SELECT * FROM nodes ORDER BY site, node'),
    staleNodes: db.prepare('SELECT id FROM nodes WHERE online = 1 AND (last_seen IS NULL OR last_seen < ?)'),
    insertTelemetry: db.prepare(`INSERT INTO telemetry (node_id, ts, seq, ph, ec, tds, wt, at, rh, lvl, lvl_low, pump, aer)
      VALUES (:node_id, :ts, :seq, :ph, :ec, :tds, :wt, :at, :rh, :lvl, :lvl_low, :pump, :aer)`),
    latestTelemetry: db.prepare('SELECT * FROM telemetry WHERE node_id = ? ORDER BY ts DESC LIMIT 1'),
    openAlarm: db.prepare('SELECT * FROM alarms WHERE node_id = ? AND code = ? AND cleared_at IS NULL'),
    openAlarmsForNode: db.prepare('SELECT * FROM alarms WHERE node_id = ? AND cleared_at IS NULL'),
    insertAlarm: db.prepare(`INSERT INTO alarms (node_id, code, severity, value, raised_at)
      VALUES (:node_id, :code, :severity, :value, :ts)`),
    clearAlarm: db.prepare('UPDATE alarms SET cleared_at = ? WHERE id = ?'),
    ackAlarm: db.prepare('UPDATE alarms SET acked_at = :ts, acked_by = :by WHERE id = :id AND acked_at IS NULL'),
    getAlarm: db.prepare('SELECT * FROM alarms WHERE id = ?'),
    insertEvent: db.prepare(`INSERT INTO events (node_id, ts, type, message, data_json) VALUES (:node_id, :ts, :type, :message, :data)`),
    insertCommand: db.prepare(`INSERT INTO commands (id, node_id, cmd, payload_json, status, source, created_at)
      VALUES (:id, :node_id, :cmd, :payload, 'sent', :source, :ts)`),
    finishCommand: db.prepare('UPDATE commands SET status = :status, error = :error, acked_at = :ts WHERE id = :id'),
  };

  const api = {
    raw: db,
    close: () => db.close(),

    // seen=false untuk pesan retained (bukan bukti node sedang hidup).
    touchNode(id, site, node, seen = true, now = Date.now()) {
      st.ensureNode.run({ id, site, node, now });
      if (seen) st.markSeen.run({ id, now });
    },
    setOnline(id, online, fw = null) {
      st.setOnline.run({ id, online: online ? 1 : 0, fw });
    },
    setState(id, state) {
      st.setState.run({ id, json: JSON.stringify(state), fw: typeof state.fw === 'string' ? state.fw : null });
    },
    setConfig(id, cfg) {
      st.setConfig.run({ id, json: JSON.stringify(cfg) });
    },
    setName(id, name) {
      return st.setName.run({ id, name }).changes > 0;
    },
    getNode(id) {
      const n = st.getNode.get(id);
      return n ? decorateNode(n, st) : null;
    },
    listNodes() {
      return st.listNodes.all().map((n) => decorateNode(n, st));
    },
    staleNodes(cutoff) {
      return st.staleNodes.all(cutoff).map((r) => r.id);
    },

    insertTelemetry(nodeId, ts, p) {
      const row = { node_id: nodeId, ts, seq: Number.isInteger(p.seq) ? p.seq : null };
      for (const f of TELEMETRY_FIELDS) row[f] = num(p[f]);
      row.lvl_low = bool(p.lvl_low);
      row.pump = bool(p.pump);
      row.aer = bool(p.aer);
      st.insertTelemetry.run(row);
      return row;
    },

    // Histori teragregasi: rata-rata per bucket (detik). Mengembalikan <= ~maxPoints titik.
    telemetryHistory(nodeId, from, to, bucketSec) {
      const b = Math.max(1, Math.floor(bucketSec)) * 1000;
      const sql = `SELECT (ts / ${b}) * ${b} AS ts, ${TELEMETRY_FIELDS.map((f) => `ROUND(AVG(${f}), 3) AS ${f}`).join(', ')},
        MAX(pump) AS pump, MAX(aer) AS aer, COUNT(*) AS n
        FROM telemetry WHERE node_id = ? AND ts >= ? AND ts <= ? GROUP BY ts / ${b} ORDER BY ts`;
      return db.prepare(sql).all(nodeId, from, to);
    },
    telemetryRaw(nodeId, from, to, limit = 100000) {
      return db
        .prepare('SELECT * FROM telemetry WHERE node_id = ? AND ts >= ? AND ts <= ? ORDER BY ts LIMIT ?')
        .all(nodeId, from, to, limit);
    },

    // --- alarm ---
    raiseAlarm(nodeId, code, severity, value, ts) {
      if (st.openAlarm.get(nodeId, code)) return null;
      const r = st.insertAlarm.run({ node_id: nodeId, code, severity, value: num(value), ts });
      return st.getAlarm.get(r.lastInsertRowid);
    },
    clearAlarm(nodeId, code, ts) {
      const a = st.openAlarm.get(nodeId, code);
      if (!a) return null;
      st.clearAlarm.run(ts, a.id);
      return st.getAlarm.get(a.id);
    },
    openAlarms(nodeId) {
      return st.openAlarmsForNode.all(nodeId);
    },
    ackAlarm(id, by, ts = Date.now()) {
      st.ackAlarm.run({ id, by, ts });
      return st.getAlarm.get(id) || null;
    },
    listAlarms({ nodeId, active, limit = 200 } = {}) {
      const where = [];
      const args = [];
      if (nodeId) { where.push('node_id = ?'); args.push(nodeId); }
      if (active === true) where.push('cleared_at IS NULL');
      const sql = `SELECT * FROM alarms ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY (cleared_at IS NULL) DESC, raised_at DESC LIMIT ?`;
      return db.prepare(sql).all(...args, limit);
    },

    // --- event & perintah ---
    logEvent(nodeId, type, message, data = null, ts = Date.now()) {
      st.insertEvent.run({ node_id: nodeId, ts, type, message: message ?? null, data: data ? JSON.stringify(data) : null });
    },
    listEvents({ nodeId, limit = 100 } = {}) {
      const sql = `SELECT * FROM events ${nodeId ? 'WHERE node_id = ?' : ''} ORDER BY id DESC LIMIT ?`;
      const rows = nodeId ? db.prepare(sql).all(nodeId, limit) : db.prepare(sql).all(limit);
      return rows.map((r) => ({ ...r, data: parse(r.data_json), data_json: undefined }));
    },
    insertCommand(id, nodeId, cmd, payload, source, ts = Date.now()) {
      st.insertCommand.run({ id, node_id: nodeId, cmd, payload: JSON.stringify(payload), source, ts });
    },
    finishCommand(id, status, error = null, ts = Date.now()) {
      st.finishCommand.run({ id, status, error, ts });
    },
    listCommands(nodeId, limit = 50) {
      return db.prepare('SELECT * FROM commands WHERE node_id = ? ORDER BY created_at DESC LIMIT ?').all(nodeId, limit);
    },

    purgeOlderThan(cutoffMs) {
      const t = db.prepare('DELETE FROM telemetry WHERE ts < ?').run(cutoffMs).changes;
      const e = db.prepare('DELETE FROM events WHERE ts < ?').run(cutoffMs).changes;
      const a = db.prepare('DELETE FROM alarms WHERE cleared_at IS NOT NULL AND cleared_at < ?').run(cutoffMs).changes;
      return { telemetry: t, events: e, alarms: a };
    },
  };
  return api;
}

function decorateNode(n, st) {
  const latest = st.latestTelemetry.get(n.id) || null;
  return {
    id: n.id,
    site: n.site,
    node: n.node,
    name: n.name,
    online: !!n.online,
    fw: n.fw,
    lastSeen: n.last_seen,
    state: parse(n.state_json),
    config: parse(n.config_json),
    latest,
    openAlarms: st.openAlarmsForNode.all(n.id),
  };
}
