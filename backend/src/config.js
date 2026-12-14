// Konfigurasi backend dari environment variable (lihat .env.example).
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

// Loader .env sederhana (tanpa dependensi). Variabel environment asli tetap menang.
export function loadDotEnv(file = path.join(here, '..', '.env')) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

export function loadConfig(env = process.env) {
  return {
    httpHost: env.HTTP_HOST || '0.0.0.0',
    httpPort: num(env.HTTP_PORT, 8080),
    mqttUrl: env.MQTT_URL || 'mqtt://127.0.0.1:1883',
    mqttUser: env.MQTT_USER || undefined,
    mqttPass: env.MQTT_PASS || undefined,
    topicRoot: env.TOPIC_ROOT || 'hydro',
    dbPath: env.DB_PATH || path.join(here, '..', 'data', 'hydro.db'),
    apiToken: env.API_TOKEN || '',               // kosong = tanpa otentikasi (hanya untuk LAN tertutup)
    commandTimeoutMs: num(env.COMMAND_TIMEOUT_MS, 5000),
    staleAfterSec: num(env.NODE_STALE_SEC, 60),  // node dianggap offline jika diam selama ini
    retentionDays: num(env.RETENTION_DAYS, 180),
    staticDir: env.STATIC_DIR || path.join(here, '..', '..', 'frontend'),
  };
}
