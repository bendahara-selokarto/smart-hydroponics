// Jembatan MQTT <-> database <-> SSE. Berlangganan semua node: <root>/+/+/+
import mqtt from 'mqtt';
import { randomUUID } from 'node:crypto';
import { parseTopic, cmdTopic, resolveTs } from './protocol.js';

const SERVER_ALARM_OFFLINE = 'NODE_OFFLINE';

export function createBridge({ config, db, hub, log = console }) {
  const pending = new Map(); // id perintah -> {resolve, timer}
  let client = null;

  const now = () => Date.now();

  function handleStatus(t, p) {
    const online = p.online === true;
    const wasOnline = !!db.getNode(t.nodeId)?.online;
    db.setOnline(t.nodeId, online, typeof p.fw === 'string' ? p.fw : null);
    const hasOfflineAlarm = db.openAlarms(t.nodeId).some((a) => a.code === SERVER_ALARM_OFFLINE);
    if (online === wasOnline && online !== hasOfflineAlarm) return; // tidak ada perubahan
    db.logEvent(t.nodeId, online ? 'online' : 'offline', online ? 'node tersambung' : 'node terputus (LWT)');
    const ts = now();
    const a = online ? db.clearAlarm(t.nodeId, SERVER_ALARM_OFFLINE, ts) : db.raiseAlarm(t.nodeId, SERVER_ALARM_OFFLINE, 'critical', null, ts);
    if (a) hub.broadcast('alarm', a);
    hub.broadcast('status', { nodeId: t.nodeId, online });
  }

  function handleTelemetry(t, p) {
    const ts = resolveTs(p.ts);
    const row = db.insertTelemetry(t.nodeId, ts, p);
    hub.broadcast('telemetry', { nodeId: t.nodeId, ...row });
  }

  // State membawa daftar alarm aktif -> rekonsiliasi (andal walau event hilang).
  function handleState(t, p) {
    db.setState(t.nodeId, p);
    const ts = now();
    const active = new Set(Array.isArray(p.alarms) ? p.alarms.filter((x) => typeof x === 'string') : []);
    for (const a of db.openAlarms(t.nodeId)) {
      if (a.code !== SERVER_ALARM_OFFLINE && !active.has(a.code)) {
        hub.broadcast('alarm', db.clearAlarm(t.nodeId, a.code, ts));
      }
    }
    for (const code of active) {
      const sev = code === 'DRY_RUN' || code === 'SENSOR_LEVEL' ? 'critical' : 'warning';
      const a = db.raiseAlarm(t.nodeId, code, sev, null, ts);
      if (a) hub.broadcast('alarm', a);
    }
    hub.broadcast('state', { nodeId: t.nodeId, state: p });
  }

  function handleEvent(t, p) {
    const ts = resolveTs(p.ts);
    if (p.type === 'alarm' && typeof p.code === 'string') {
      const a = p.active
        ? db.raiseAlarm(t.nodeId, p.code, p.severity === 'critical' ? 'critical' : 'warning', p.value, ts)
        : db.clearAlarm(t.nodeId, p.code, ts);
      db.logEvent(t.nodeId, 'alarm', `${p.code} ${p.active ? 'aktif' : 'normal'}`, p, ts);
      if (a) hub.broadcast('alarm', a);
    } else {
      db.logEvent(t.nodeId, String(p.type || 'info'), typeof p.msg === 'string' ? p.msg : null, p, ts);
      hub.broadcast('event', { nodeId: t.nodeId, ...p });
    }
  }

  function handleConfig(t, p) {
    const { v, ...cfg } = p;
    db.setConfig(t.nodeId, cfg);
    hub.broadcast('config', { nodeId: t.nodeId, config: cfg });
  }

  function handleAck(t, p) {
    if (typeof p.id !== 'string') return;
    const status = p.ok ? 'ok' : 'error';
    db.finishCommand(p.id, status, p.err ?? null);
    const w = pending.get(p.id);
    if (w) {
      clearTimeout(w.timer);
      pending.delete(p.id);
      // ack OK untuk set_config = node sudah memvalidasi & menerapkan nilai tsb.
      // Gabungkan langsung agar tidak bergantung pada pesan "config" (QoS0, bisa hilang).
      if (p.ok && w.cmd.cmd === 'set_config') {
        const merged = { ...(db.getNode(t.nodeId)?.config || {}), ...w.cmd.config };
        handleConfig(t, merged);
      }
      w.resolve({ id: p.id, status, ok: !!p.ok, err: p.err ?? null });
    }
    hub.broadcast('ack', { nodeId: t.nodeId, ...p });
  }

  const handlers = {
    status: handleStatus,
    telemetry: handleTelemetry,
    state: handleState,
    event: handleEvent,
    config: handleConfig,
    ack: handleAck,
  };

  function onMessage(topic, buf, packet) {
    const live = !packet?.retain;
    const t = parseTopic(topic, config.topicRoot);
    if (!t) return;
    let p;
    try {
      p = JSON.parse(buf.toString('utf8'));
    } catch {
      log.warn?.(`payload bukan JSON di ${topic}`);
      return;
    }
    if (!p || typeof p !== 'object' || Array.isArray(p)) return;
    try {
      // Status online retained: beri waktu tenggang staleAfterSec sebelum dicek ulang.
      db.touchNode(t.nodeId, t.site, t.node, live || (t.kind === 'status' && p.online === true));
      // Pesan live apa pun (selain status) berarti node hidup.
      if (live && t.kind !== 'status' && !db.getNode(t.nodeId)?.online) {
        handleStatus(t, { online: true });
      }
      handlers[t.kind](t, p);
    } catch (e) {
      log.error?.(`gagal memproses ${topic}: ${e.message}`);
    }
  }

  // Tandai offline node yang diam terlalu lama (mis. listrik padam tanpa LWT terkirim).
  function checkStale() {
    const cutoff = now() - config.staleAfterSec * 1000;
    for (const id of db.staleNodes(cutoff)) {
      const [site, node] = id.split('/');
      handleStatus({ nodeId: id, site, node }, { online: false });
    }
  }
  const staleTimer = setInterval(checkStale, 10000);
  staleTimer.unref();

  return {
    start() {
      return new Promise((resolve) => {
        client = mqtt.connect(config.mqttUrl, {
          username: config.mqttUser,
          password: config.mqttPass,
          clientId: `hydro-backend-${randomUUID().slice(0, 8)}`,
          reconnectPeriod: 2000,
          connectTimeout: 5000,
          clean: true,
        });
        client.on('connect', () => {
          log.info?.(`MQTT tersambung ke ${config.mqttUrl}`);
          client.subscribe(`${config.topicRoot}/+/+/+`, { qos: 1 });
          hub.broadcast('broker', { connected: true });
          resolve();
        });
        client.on('reconnect', () => log.warn?.('MQTT reconnect...'));
        client.on('close', () => hub.broadcast('broker', { connected: false }));
        client.on('error', (e) => log.error?.(`MQTT error: ${e.message}`));
        client.on('message', onMessage);
        // Jangan blokir start HTTP bila broker belum ada; reconnect berjalan otomatis.
        setTimeout(resolve, 3000).unref();
      });
    },

    connected: () => !!client?.connected,

    // Kirim perintah ke node dan tunggu ack (atau timeout).
    sendCommand(site, node, cmd, source = 'api') {
      const nodeId = `${site}/${node}`;
      const id = randomUUID().replace(/-/g, '').slice(0, 16);
      const payload = { v: 1, id, ...cmd };
      db.insertCommand(id, nodeId, cmd.cmd, payload, source);
      db.logEvent(nodeId, 'command', `${cmd.cmd} dari ${source}`, payload);
      return new Promise((resolve) => {
        if (!client?.connected) {
          db.finishCommand(id, 'error', 'broker not connected');
          resolve({ id, status: 'error', ok: false, err: 'broker not connected' });
          return;
        }
        const timer = setTimeout(() => {
          pending.delete(id);
          db.finishCommand(id, 'timeout', 'no ack from node');
          resolve({ id, status: 'timeout', ok: false, err: 'no ack from node' });
        }, config.commandTimeoutMs);
        pending.set(id, { resolve, timer, cmd });
        client.publish(cmdTopic(config.topicRoot, site, node), JSON.stringify(payload), { qos: 1 });
      });
    },

    async stop() {
      clearInterval(staleTimer);
      for (const w of pending.values()) clearTimeout(w.timer);
      pending.clear();
      if (client) await client.endAsync(true);
    },

    _checkStale: checkStale,
  };
}
