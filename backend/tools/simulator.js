#!/usr/bin/env node
// Simulator node ESP32 — memakai protokol MQTT yang sama persis dengan firmware.
// Untuk demo & uji integrasi tanpa perangkat keras.
//
//   node tools/simulator.js [--url mqtt://127.0.0.1:1883] [--site gh1] [--nodes 2]
//                           [--user node --pass xxx] [--interval 5] [--drain]
//
// --drain : level tandon turun cepat untuk mendemonstrasikan proteksi dry-run
//           (lalu "diisi ulang" otomatis).
import mqtt from 'mqtt';
import { pathToFileURL } from 'node:url';
import { validateConfigPatch } from '../src/protocol.js';

const DEFAULT_CONFIG = {
  pumpOnSec: 60, pumpOffSec: 60, aeratorOnSec: 1, aeratorOffSec: 0,
  phMin: 5.5, phMax: 6.5, ecMin: 1.2, ecMax: 2.4, wtMin: 18, wtMax: 28, atMax: 35, rhMax: 90,
  levelWarnPct: 30, levelCutPct: 15, levelRestorePct: 25, useFloatSwitch: true,
  alarmDelaySec: 10, manualTimeoutMin: 60, minSwitchSec: 5, telemetrySec: 5,
  phSlope: -5.7, phOffset: 21.34, ecK: 1, tdsFactor: 0.5, tankEmptyCm: 50, tankFullCm: 10,
};

const r1 = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export class SimNode {
  constructor({ url, site, node, user, pass, interval = 5, drain = false, log = console }) {
    Object.assign(this, { url, site, node, drain, log });
    this.base = `hydro/${site}/${node}`;
    this.cfg = { ...DEFAULT_CONFIG, telemetrySec: interval };
    this.mode = 'AUTO';
    this.req = { pump: true, aer: true };
    this.out = { pump: false, aer: false };
    this.dryRun = false;
    this.alarms = new Set();
    this.seq = 0;
    this.t0 = Date.now();
    this.phaseStart = Date.now();
    this.lastManual = Date.now();
    this.env = { ph: 6.0, ec: 1.7, wt: 24, at: 29, rh: 70, lvl: 85 + Math.random() * 10 };
    this.opts = { user, pass };
  }

  start() {
    this.client = mqtt.connect(this.url, {
      username: this.opts.user,
      password: this.opts.pass,
      clientId: `sim-${this.site}-${this.node}`,
      reconnectPeriod: 2000,
      will: { topic: `${this.base}/status`, payload: JSON.stringify({ v: 1, online: false }), qos: 1, retain: true },
    });
    this.client.on('connect', () => {
      this.log.info?.(`[${this.node}] tersambung`);
      this.pub('status', { v: 1, online: true, fw: 'sim-1.0.0' }, true);
      this.pub('config', { v: 1, ...this.cfg }, true);
      this.client.subscribe(`${this.base}/cmd`, { qos: 1 });
      this.publishState();
    });
    this.client.on('message', (_t, buf) => this.onCommand(buf));
    this.tick = setInterval(() => this.step(), 1000);
    this.telem = setInterval(() => this.publishTelemetry(), this.cfg.telemetrySec * 1000);
    return this;
  }

  async stop({ graceful = true } = {}) {
    clearInterval(this.tick);
    clearInterval(this.telem);
    if (graceful) await this.client.endAsync();
    else this.client.stream.destroy(); // putus mendadak -> broker kirim LWT
  }

  pub(kind, obj, retain = false) {
    if (this.client?.connected) this.client.publish(`${this.base}/${kind}`, JSON.stringify(obj), { qos: 0, retain });
  }

  // ---- Fisika sederhana + logika kontrol (meniru HydroCore) ----
  step() {
    const e = this.env;
    const t = (Date.now() - this.t0) / 1000;
    e.ph += (Math.random() - 0.5) * 0.02 + 0.0005;
    e.ec += (Math.random() - 0.5) * 0.01;
    e.wt = 24 + 2 * Math.sin(t / 600) + (Math.random() - 0.5) * 0.1;
    e.at = 29 + 4 * Math.sin(t / 900) + (Math.random() - 0.5) * 0.2;
    e.rh = 70 - 8 * Math.sin(t / 900) + (Math.random() - 0.5);
    e.lvl -= this.drain ? 0.8 : 0.002;
    if (this.drain && e.lvl < 8) e.lvl = 90; // isi ulang otomatis
    e.lvl = Math.max(0, Math.min(100, e.lvl));

    const c = this.cfg;
    if (this.mode === 'MANUAL' && c.manualTimeoutMin && Date.now() - this.lastManual > c.manualTimeoutMin * 60000) {
      this.mode = 'AUTO';
      this.pub('event', { v: 1, ts: 0, type: 'info', msg: 'manual timeout, kembali ke AUTO' });
    }
    if (this.mode === 'AUTO') {
      const now = Date.now();
      if (c.pumpOnSec === 0) this.req.pump = false;
      else if (c.pumpOffSec === 0) this.req.pump = true;
      else if (now - this.phaseStart >= (this.req.pump ? c.pumpOnSec : c.pumpOffSec) * 1000) {
        this.req.pump = !this.req.pump;
        this.phaseStart = now;
      }
      this.req.aer = c.aeratorOnSec > 0;
    }
    if (!this.dryRun && e.lvl < c.levelCutPct) this.dryRun = true;
    if (this.dryRun && e.lvl >= c.levelRestorePct) this.dryRun = false;
    const prevOut = { ...this.out };
    this.out.pump = this.req.pump && !this.dryRun;
    this.out.aer = this.req.aer;

    const want = new Set();
    if (e.ph < c.phMin) want.add('PH_LOW');
    if (e.ph > c.phMax) want.add('PH_HIGH');
    if (e.ec < c.ecMin) want.add('EC_LOW');
    if (e.ec > c.ecMax) want.add('EC_HIGH');
    if (e.wt > c.wtMax) want.add('WTEMP_HIGH');
    if (e.wt < c.wtMin) want.add('WTEMP_LOW');
    if (e.at > c.atMax) want.add('ATEMP_HIGH');
    if (e.rh > c.rhMax) want.add('HUM_HIGH');
    if (e.lvl < c.levelWarnPct) want.add('LEVEL_LOW');
    if (this.dryRun) want.add('DRY_RUN');
    let changed = prevOut.pump !== this.out.pump || prevOut.aer !== this.out.aer;
    for (const a of new Set([...want, ...this.alarms])) {
      if (want.has(a) === this.alarms.has(a)) continue;
      const active = want.has(a);
      active ? this.alarms.add(a) : this.alarms.delete(a);
      this.pub('event', { v: 1, ts: Math.floor(Date.now() / 1000), type: 'alarm', code: a,
        severity: a === 'DRY_RUN' ? 'critical' : 'warning', active, value: r1(e.lvl) });
      changed = true;
    }
    if (changed || t % 30 < 1) this.publishState();
  }

  publishTelemetry() {
    const e = this.env;
    this.pub('telemetry', {
      v: 1, ts: Math.floor(Date.now() / 1000), seq: ++this.seq, up: Math.floor((Date.now() - this.t0) / 1000),
      ph: r1(e.ph), ec: r1(e.ec, 3), tds: Math.round(e.ec * 1000 * this.cfg.tdsFactor), wt: r1(e.wt, 1),
      at: r1(e.at, 1), rh: r1(e.rh, 1), lvl: r1(e.lvl, 1), lvl_low: e.lvl < this.cfg.levelCutPct,
      pump: this.out.pump, aer: this.out.aer,
    });
  }

  publishState() {
    this.pub('state', {
      v: 1, ts: Math.floor(Date.now() / 1000), mode: this.mode, pump: this.out.pump, aer: this.out.aer,
      pump_req: this.req.pump, aer_req: this.req.aer, dry_run: this.dryRun, interlock: this.dryRun,
      alarms: [...this.alarms], rssi: -55, fw: 'sim-1.0.0', up: Math.floor((Date.now() - this.t0) / 1000),
    }, true);
  }

  onCommand(buf) {
    let c;
    try { c = JSON.parse(buf.toString()); } catch { return this.ack('', false, 'invalid json'); }
    const ack = (ok, err = null) => this.ack(c.id ?? '', ok, err);
    switch (c.cmd) {
      case 'set_mode':
        if (!['AUTO', 'MANUAL'].includes(c.mode)) return ack(false, 'mode must be AUTO|MANUAL');
        if (c.mode !== this.mode) {
          this.mode = c.mode;
          if (c.mode === 'MANUAL') { this.req = { ...this.out }; this.lastManual = Date.now(); }
          else this.phaseStart = Date.now();
        }
        break;
      case 'set_output':
        if (this.mode !== 'MANUAL') return ack(false, 'not in MANUAL mode');
        this.req[c.target === 'pump' ? 'pump' : 'aer'] = !!c.on;
        this.lastManual = Date.now();
        if (c.target === 'pump' && c.on && this.dryRun) { this.step(); return ack(true, 'pump interlocked (dry-run)'); }
        break;
      case 'set_config': {
        const err = validateConfigPatch(c.config, this.cfg);
        if (err) return ack(false, err);
        Object.assign(this.cfg, c.config);
        this.pub('config', { v: 1, ...this.cfg }, true);
        break;
      }
      case 'reset_config':
        this.cfg = { ...DEFAULT_CONFIG };
        this.pub('config', { v: 1, ...this.cfg }, true);
        break;
      case 'get_config': this.pub('config', { v: 1, ...this.cfg }, true); break;
      case 'get_state': break;
      case 'get_raw': this.pub('event', { v: 1, type: 'raw', ph_v: 2.1, ec_v: 1.2, dist_cm: 15 }); break;
      case 'reboot': break;
      default: return ack(false, 'unknown cmd');
    }
    this.step();
    this.publishState();
    ack(true);
  }

  ack(id, ok, err) { this.pub('ack', { v: 1, id, ok, err }); }
}

// ---- CLI ----
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
  };
  const n = Number(arg('nodes', 2));
  const nodes = [];
  for (let i = 1; i <= n; i++) {
    nodes.push(new SimNode({
      url: arg('url', 'mqtt://127.0.0.1:1883'),
      site: arg('site', 'gh1'),
      node: `tandon-${String(i).padStart(2, '0')}`,
      user: arg('user', undefined),
      pass: arg('pass', undefined),
      interval: Number(arg('interval', 5)),
      drain: process.argv.includes('--drain') && i === 1,
    }).start());
  }
  console.log(`Simulator: ${n} node berjalan. Ctrl+C untuk berhenti.`);
  process.on('SIGINT', async () => { await Promise.all(nodes.map((x) => x.stop())); process.exit(0); });
}
