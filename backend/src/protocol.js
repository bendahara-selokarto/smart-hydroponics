// Kontrak MQTT sisi server: parsing topik, validasi perintah & konfigurasi.
// Harus sejalan dengan firmware/lib/Protocol dan docs/mqtt-api.md.

export const SCHEMA_VERSION = 1;
export const MESSAGE_KINDS = ['telemetry', 'state', 'event', 'status', 'config', 'ack'];
const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

export function parseTopic(topic, root) {
  const parts = topic.split('/');
  if (parts.length !== 4 || parts[0] !== root) return null;
  const [, site, node, kind] = parts;
  if (!ID_RE.test(site) || !ID_RE.test(node) || !MESSAGE_KINDS.includes(kind)) return null;
  return { site, node, kind, nodeId: `${site}/${node}` };
}

export const isValidId = (s) => typeof s === 'string' && ID_RE.test(s);
export const cmdTopic = (root, site, node) => `${root}/${site}/${node}/cmd`;

// Spesifikasi field konfigurasi (batas = sama dengan validateSettings() firmware).
// Validasi final tetap di firmware; ini hanya agar error cepat terlihat di dashboard.
export const CONFIG_FIELDS = {
  pumpOnSec: { type: 'int', min: 0, max: 43200 },
  pumpOffSec: { type: 'int', min: 0, max: 43200 },
  aeratorOnSec: { type: 'int', min: 0, max: 43200 },
  aeratorOffSec: { type: 'int', min: 0, max: 43200 },
  phMin: { type: 'num', min: 0, max: 14 },
  phMax: { type: 'num', min: 0, max: 14 },
  ecMin: { type: 'num', min: 0, max: 10 },
  ecMax: { type: 'num', min: 0, max: 10 },
  wtMin: { type: 'num', min: 0, max: 50 },
  wtMax: { type: 'num', min: 0, max: 50 },
  atMax: { type: 'num', min: 0, max: 60 },
  rhMax: { type: 'num', min: 0, max: 100 },
  levelWarnPct: { type: 'num', min: 5, max: 100 },
  levelCutPct: { type: 'num', min: 5, max: 95 },
  levelRestorePct: { type: 'num', min: 5, max: 95 },
  useFloatSwitch: { type: 'bool' },
  alarmDelaySec: { type: 'int', min: 0, max: 3600 },
  manualTimeoutMin: { type: 'int', min: 0, max: 1440 },
  minSwitchSec: { type: 'int', min: 0, max: 600 },
  telemetrySec: { type: 'int', min: 1, max: 3600 },
  phSlope: { type: 'num', min: -100, max: 100 },
  phOffset: { type: 'num', min: -100, max: 100 },
  ecK: { type: 'num', min: 0.01, max: 10 },
  tdsFactor: { type: 'num', min: 0.01, max: 1 },
  tankEmptyCm: { type: 'num', min: 7, max: 400 },
  tankFullCm: { type: 'num', min: 2, max: 395 },
};

function checkField(key, v) {
  const spec = CONFIG_FIELDS[key];
  if (!spec) return `unknown field ${key}`;
  if (spec.type === 'bool') return typeof v === 'boolean' ? null : `${key} must be boolean`;
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${key} must be a number`;
  if (spec.type === 'int' && !Number.isInteger(v)) return `${key} must be an integer`;
  if (v < spec.min || v > spec.max) return `${key} must be within ${spec.min}..${spec.max}`;
  return null;
}

// Validasi perubahan konfigurasi parsial terhadap konfigurasi saat ini (jika diketahui).
export function validateConfigPatch(patch, current = null) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return 'config must be an object';
  const keys = Object.keys(patch);
  if (!keys.length) return 'config is empty';
  for (const k of keys) {
    const e = checkField(k, patch[k]);
    if (e) return e;
  }
  const m = { ...(current || {}), ...patch };
  const pair = (a, b, msg) => (m[a] !== undefined && m[b] !== undefined && !(m[a] < m[b]) ? msg : null);
  return (
    pair('phMin', 'phMax', 'phMin must be < phMax') ||
    pair('ecMin', 'ecMax', 'ecMin must be < ecMax') ||
    pair('wtMin', 'wtMax', 'wtMin must be < wtMax') ||
    pair('levelCutPct', 'levelRestorePct', 'levelCutPct must be < levelRestorePct') ||
    (m.levelWarnPct !== undefined && m.levelCutPct !== undefined && m.levelWarnPct < m.levelCutPct
      ? 'levelWarnPct must be >= levelCutPct'
      : null) ||
    (m.tankEmptyCm !== undefined && m.tankFullCm !== undefined && !(m.tankEmptyCm > m.tankFullCm + 5)
      ? 'tankEmptyCm must be > tankFullCm + 5'
      : null) ||
    null
  );
}

// Validasi & normalisasi perintah dari API. Mengembalikan {cmd} atau {error}.
export function buildCommand(body, currentConfig = null) {
  if (!body || typeof body !== 'object') return { error: 'body must be a JSON object' };
  switch (body.cmd) {
    case 'set_mode':
      if (!['AUTO', 'MANUAL'].includes(body.mode)) return { error: 'mode must be AUTO or MANUAL' };
      return { cmd: { cmd: 'set_mode', mode: body.mode } };
    case 'set_output':
      if (!['pump', 'aerator'].includes(body.target)) return { error: 'target must be pump or aerator' };
      if (typeof body.on !== 'boolean') return { error: 'on must be boolean' };
      return { cmd: { cmd: 'set_output', target: body.target, on: body.on } };
    case 'set_config': {
      const e = validateConfigPatch(body.config, currentConfig);
      return e ? { error: e } : { cmd: { cmd: 'set_config', config: body.config } };
    }
    case 'get_config':
    case 'get_state':
    case 'get_raw':
    case 'reset_config':
    case 'reboot':
      return { cmd: { cmd: body.cmd } };
    default:
      return { error: 'unknown cmd' };
  }
}

// Timestamp payload (detik epoch) -> ms. Jika jam node belum sinkron / meleset > 1 hari,
// pakai waktu terima server.
export function resolveTs(payloadTs, now = Date.now()) {
  if (typeof payloadTs === 'number' && payloadTs > 1.7e9) {
    const ms = payloadTs * 1000;
    if (Math.abs(ms - now) < 86400000) return ms;
  }
  return now;
}
