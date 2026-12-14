// Uji integrasi end-to-end: broker MQTT (aedes, in-process) + backend + simulator node.
// Menguji alur nyata: telemetri -> DB -> REST/SSE, perintah REST -> MQTT -> ack,
// validasi setpoint, alarm, LWT offline, dan reconnect setelah broker restart.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { Aedes } from 'aedes';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { SimNode } from '../tools/simulator.js';

const quiet = { info() {}, warn() {}, error: console.error };
let brokerPort, broker, brokerServer, app, base, sim, tmp;
const sockets = new Set();

async function startBroker(port = 0) {
  broker = await Aedes.createBroker();
  brokerServer = net.createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    broker.handle(s);
  });
  await new Promise((r) => brokerServer.listen(port, '127.0.0.1', r));
  return brokerServer.address().port;
}

async function stopBroker() {
  for (const s of sockets) s.destroy();
  await new Promise((r) => brokerServer.close(r));
  await new Promise((r) => broker.close(r));
}

async function waitFor(fn, { timeout = 8000, interval = 100, msg = 'condition' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for ${msg}`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

const api = async (method, p, body) => {
  const res = await fetch(base + p, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};

before(async () => {
  brokerPort = await startBroker();
  tmp = mkdtempSync(path.join(os.tmpdir(), 'hydro-test-'));
  const config = {
    ...loadConfig({}),
    httpHost: '127.0.0.1',
    httpPort: 0,
    mqttUrl: `mqtt://127.0.0.1:${brokerPort}`,
    dbPath: path.join(tmp, 'test.db'),
    commandTimeoutMs: 1500,
    staleAfterSec: 3600,
  };
  app = createApp(config, { log: quiet });
  const addr = await app.start();
  base = `http://127.0.0.1:${addr.port}`;
  sim = new SimNode({ url: config.mqttUrl, site: 'gh1', node: 'tandon-01', interval: 1, log: quiet }).start();
});

after(async () => {
  await sim?.stop().catch(() => {});
  await app?.stop();
  await stopBroker();
  rmSync(tmp, { recursive: true, force: true });
});

test('IT-01 node terdaftar otomatis, online, dan config terbaca', async () => {
  const node = await waitFor(async () => {
    const r = await api('GET', '/api/nodes/gh1/tandon-01');
    return r.status === 200 && r.body.online && r.body.config && r.body.latest ? r.body : null;
  }, { msg: 'node online with telemetry' });
  assert.equal(node.state.mode, 'AUTO');
  assert.equal(node.config.phMin, 5.5);
  for (const f of ['ph', 'ec', 'tds', 'wt', 'at', 'rh', 'lvl']) assert.equal(typeof node.latest[f], 'number', f);
});

test('IT-02 histori telemetri tersimpan dan bisa diekspor CSV', async () => {
  await waitFor(async () => (await api('GET', '/api/nodes/gh1/tandon-01/telemetry?bucket=1')).body.points?.length >= 2,
    { msg: '>=2 telemetry points' });
  const csv = await api('GET', '/api/nodes/gh1/tandon-01/telemetry.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.body.split('\n')[0], /^time_iso,ts,ph,ec/);
  assert.ok(csv.body.split('\n').length >= 3);
});

test('IT-03 SSE mengirim telemetri real-time', async () => {
  const ctrl = new AbortController();
  const res = await fetch(base + '/api/stream', { signal: ctrl.signal });
  const reader = res.body.getReader();
  let buf = '';
  await waitFor(async () => {
    const { value } = await reader.read();
    buf += new TextDecoder().decode(value);
    return buf.includes('event: telemetry');
  }, { msg: 'SSE telemetry event' });
  ctrl.abort();
});

test('IT-04 kontrol manual: AUTO ditolak, MANUAL diterima, status berubah', async () => {
  let r = await api('PUT', '/api/nodes/gh1/tandon-01/outputs/aerator', { on: false });
  assert.equal(r.status, 422);
  assert.equal(r.body.err, 'not in MANUAL mode');

  r = await api('PUT', '/api/nodes/gh1/tandon-01/mode', { mode: 'MANUAL' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ok, true);

  r = await api('PUT', '/api/nodes/gh1/tandon-01/outputs/aerator', { on: false });
  assert.equal(r.status, 200);
  await waitFor(async () => (await api('GET', '/api/nodes/gh1/tandon-01')).body.state.aer === false, { msg: 'aerator off' });

  r = await api('PUT', '/api/nodes/gh1/tandon-01/mode', { mode: 'AUTO' });
  assert.equal(r.status, 200);
  const cmds = (await api('GET', '/api/nodes/gh1/tandon-01/commands')).body;
  assert.ok(cmds.length >= 4);
  assert.ok(cmds.every((c) => c.status !== 'sent'), 'semua perintah tercatat hasilnya');
});

test('IT-05 setpoint: input tidak valid ditolak server, yang valid diterapkan node', async () => {
  let r = await api('PUT', '/api/nodes/gh1/tandon-01/config', { phMin: 7.0 }); // > phMax 6.5
  assert.equal(r.status, 400);
  assert.match(r.body.error, /phMin/);
  r = await api('PUT', '/api/nodes/gh1/tandon-01/config', { phMin: 5.8, phMax: 6.2 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await waitFor(async () => (await api('GET', '/api/nodes/gh1/tandon-01')).body.config.phMax === 6.2, { msg: 'config applied' });
});

test('IT-06 alarm dari node tercatat, bisa di-ack, dan hilang saat normal', async () => {
  // Paksa alarm pH tinggi dengan mempersempit batas.
  await api('PUT', '/api/nodes/gh1/tandon-01/config', { phMin: 1, phMax: 2 });
  const alarm = await waitFor(async () => (await api('GET', '/api/alarms?active=1')).body.find((a) => a.code === 'PH_HIGH'),
    { msg: 'PH_HIGH alarm' });
  const ack = await api('POST', `/api/alarms/${alarm.id}/ack`, { by: 'tester' });
  assert.equal(ack.body.acked_by, 'tester');
  await api('PUT', '/api/nodes/gh1/tandon-01/config', { phMin: 5.5, phMax: 6.5 });
  await waitFor(async () => !(await api('GET', '/api/alarms?active=1')).body.some((a) => a.code === 'PH_HIGH'),
    { msg: 'PH_HIGH cleared' });
});

test('IT-07 API menolak input buruk', async () => {
  assert.equal((await api('GET', '/api/nodes/gh1/tidak-ada')).status, 404);
  assert.equal((await api('PUT', '/api/nodes/gh1/tandon-01/outputs/heater', { on: true })).status, 400);
  assert.equal((await api('POST', '/api/nodes/gh1/tandon-01/commands', { cmd: 'format_disk' })).status, 400);
  assert.equal((await api('GET', '/api/nodes/..%2F..%2Fetc/x')).status, 400);
  assert.equal((await api('DELETE', '/api/nodes')).status, 405);
  const page = await api('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.body, /<html/i);
});

test('IT-08 reconnect otomatis setelah broker restart', async () => {
  const before = (await api('GET', '/api/nodes/gh1/tandon-01')).body.latest.ts;
  await stopBroker();
  await new Promise((r) => setTimeout(r, 1500));
  await startBroker(brokerPort);
  await waitFor(async () => (await api('GET', '/api/health')).body.broker, { timeout: 15000, msg: 'backend reconnect' });
  await waitFor(async () => (await api('GET', '/api/nodes/gh1/tandon-01')).body.latest.ts > before + 2000,
    { timeout: 15000, msg: 'telemetry after reconnect' });
});

test('IT-09 node putus mendadak -> LWT -> offline + alarm NODE_OFFLINE, perintah ditolak 409', async () => {
  await sim.stop({ graceful: false });
  await waitFor(async () => (await api('GET', '/api/nodes/gh1/tandon-01')).body.online === false, { msg: 'node offline' });
  const alarms = (await api('GET', '/api/alarms?active=1')).body;
  assert.ok(alarms.some((a) => a.code === 'NODE_OFFLINE' && a.severity === 'critical'));
  assert.equal((await api('PUT', '/api/nodes/gh1/tandon-01/mode', { mode: 'MANUAL' })).status, 409);
});
