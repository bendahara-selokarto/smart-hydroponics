// Perakitan aplikasi: DB + hub SSE + bridge MQTT + server HTTP + job retensi.
import http from 'node:http';
import { openDb } from './db.js';
import { createHub } from './hub.js';
import { createBridge } from './mqtt-bridge.js';
import { createApi } from './api.js';

export function createApp(config, { log = console } = {}) {
  const db = openDb(config.dbPath);
  const hub = createHub();
  const bridge = createBridge({ config, db, hub, log });
  const handler = createApi({ config, db, hub, bridge });
  const server = http.createServer(handler);

  const purge = () => {
    if (!config.retentionDays) return;
    const r = db.purgeOlderThan(Date.now() - config.retentionDays * 86400e3);
    if (r.telemetry || r.events || r.alarms) log.info?.(`retensi: hapus ${JSON.stringify(r)}`);
  };
  let purgeTimer;

  return {
    db,
    hub,
    bridge,
    server,
    async start() {
      await bridge.start();
      await new Promise((resolve) => server.listen(config.httpPort, config.httpHost, resolve));
      purge();
      purgeTimer = setInterval(purge, 6 * 3600e3);
      purgeTimer.unref();
      return server.address();
    },
    async stop() {
      clearInterval(purgeTimer);
      hub.close();
      await bridge.stop();
      await new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
      db.close();
    },
  };
}
