// REST API + SSE + penyaji file statis dashboard. Dokumentasi: docs/rest-api.md
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { buildCommand, isValidId, validateConfigPatch } from './protocol.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}

async function readJson(req, limit = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'body too large');
    chunks.push(c);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid JSON body');
  }
}

function intParam(v, def, min, max) {
  if (v === null || v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `invalid number: ${v}`);
  return Math.min(max, Math.max(min, Math.floor(n)));
}

// Pilih ukuran bucket agar grafik memuat <= ~600 titik.
export function pickBucketSec(fromMs, toMs, telemetrySec = 5) {
  const span = Math.max(1, (toMs - fromMs) / 1000);
  const steps = [telemetrySec, 30, 60, 300, 600, 1800, 3600, 3 * 3600, 6 * 3600, 86400];
  return steps.find((s) => span / s <= 600) ?? 86400;
}

const CSV_FIELDS = ['ts', 'ph', 'ec', 'tds', 'wt', 'at', 'rh', 'lvl', 'lvl_low', 'pump', 'aer'];

export function createApi({ config, db, hub, bridge }) {
  const routes = [];
  const route = (method, pattern, handler, { write = false } = {}) => {
    const keys = [];
    const re = new RegExp(
      '^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$',
    );
    routes.push({ method, re, keys, handler, write });
  };

  const nodeParams = (p) => {
    if (!isValidId(p.site) || !isValidId(p.node)) throw new HttpError(400, 'invalid site/node id');
    return { site: p.site, node: p.node, nodeId: `${p.site}/${p.node}` };
  };
  const requireNode = (p) => {
    const n = nodeParams(p);
    const rec = db.getNode(n.nodeId);
    if (!rec) throw new HttpError(404, 'node not found');
    return { ...n, rec };
  };

  async function runCommand(p, body, req) {
    const { site, node, rec } = requireNode(p);
    const built = buildCommand(body, rec.config);
    if (built.error) throw new HttpError(400, built.error);
    if (!rec.online && !body.force) throw new HttpError(409, 'node offline');
    const r = await bridge.sendCommand(site, node, built.cmd, req.headers['x-client'] || 'dashboard');
    return [r.ok ? 200 : r.status === 'timeout' ? 504 : 422, r];
  }

  // ---------------- Rute ----------------
  route('GET', '/api/health', () => [200, { ok: true, broker: bridge.connected(), clients: hub.size(), time: Date.now() }]);

  route('GET', '/api/nodes', () => [200, db.listNodes()]);

  route('GET', '/api/nodes/:site/:node', (p) => [200, requireNode(p).rec]);

  route('PATCH', '/api/nodes/:site/:node', async (p, req) => {
    const { nodeId } = requireNode(p);
    const body = await readJson(req);
    if (typeof body.name !== 'string' || body.name.length > 64) throw new HttpError(400, 'name must be a string (<=64)');
    db.setName(nodeId, body.name.trim() || null);
    return [200, db.getNode(nodeId)];
  }, { write: true });

  route('GET', '/api/nodes/:site/:node/telemetry', (p, req, url) => {
    const { nodeId, rec } = requireNode(p);
    const to = intParam(url.searchParams.get('to'), Date.now(), 0, 8.64e15);
    const from = intParam(url.searchParams.get('from'), to - 24 * 3600e3, 0, to);
    const bucket = intParam(url.searchParams.get('bucket'), pickBucketSec(from, to, rec.config?.telemetrySec || 5), 1, 86400);
    return [200, { nodeId, from, to, bucket, points: db.telemetryHistory(nodeId, from, to, bucket) }];
  });

  route('GET', '/api/nodes/:site/:node/telemetry.csv', (p, req, url, res) => {
    const { nodeId, node } = requireNode(p);
    const to = intParam(url.searchParams.get('to'), Date.now(), 0, 8.64e15);
    const from = intParam(url.searchParams.get('from'), to - 24 * 3600e3, 0, to);
    const rows = db.telemetryRaw(nodeId, from, to);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${node}-${new Date(from).toISOString().slice(0, 10)}.csv"`,
    });
    res.write('time_iso,' + CSV_FIELDS.join(',') + '\n');
    for (const r of rows) {
      res.write(new Date(r.ts).toISOString() + ',' + CSV_FIELDS.map((f) => r[f] ?? '').join(',') + '\n');
    }
    res.end();
    return null;
  });

  route('GET', '/api/nodes/:site/:node/commands', (p) => [200, db.listCommands(requireNode(p).nodeId)]);

  route('POST', '/api/nodes/:site/:node/commands', async (p, req) => runCommand(p, await readJson(req), req), { write: true });

  // Rute ringkas untuk dashboard
  route('PUT', '/api/nodes/:site/:node/mode', async (p, req) => {
    const b = await readJson(req);
    return runCommand(p, { cmd: 'set_mode', mode: b.mode, force: b.force }, req);
  }, { write: true });

  route('PUT', '/api/nodes/:site/:node/outputs/:target', async (p, req) => {
    const b = await readJson(req);
    return runCommand(p, { cmd: 'set_output', target: p.target, on: b.on, force: b.force }, req);
  }, { write: true });

  route('PUT', '/api/nodes/:site/:node/config', async (p, req) => {
    const b = await readJson(req);
    const e = validateConfigPatch(b, requireNode(p).rec.config);
    if (e) throw new HttpError(400, e);
    return runCommand(p, { cmd: 'set_config', config: b }, req);
  }, { write: true });

  route('GET', '/api/alarms', (p, req, url) => {
    const node = url.searchParams.get('node');
    const active = url.searchParams.get('active');
    return [200, db.listAlarms({
      nodeId: node || undefined,
      active: active === '1' || active === 'true' ? true : undefined,
      limit: intParam(url.searchParams.get('limit'), 200, 1, 2000),
    })];
  });

  route('POST', '/api/alarms/:id/ack', async (p, req) => {
    const id = intParam(p.id, 0, 0, Number.MAX_SAFE_INTEGER);
    const b = await readJson(req);
    const a = db.ackAlarm(id, typeof b.by === 'string' ? b.by.slice(0, 64) : 'operator');
    if (!a) throw new HttpError(404, 'alarm not found');
    hub.broadcast('alarm', a);
    return [200, a];
  }, { write: true });

  route('GET', '/api/events', (p, req, url) => [200, db.listEvents({
    nodeId: url.searchParams.get('node') || undefined,
    limit: intParam(url.searchParams.get('limit'), 100, 1, 1000),
  })]);

  route('GET', '/api/stream', (p, req, url, res) => {
    hub.attach(req, res);
    return null;
  });

  // ---------------- Static ----------------
  function serveStatic(url, res) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(config.staticDir, rel));
    if (!file.startsWith(path.normalize(config.staticDir))) return false;
    let st;
    try {
      st = statSync(file);
    } catch {
      return false;
    }
    if (!st.isFile()) return false;
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    createReadStream(file).pipe(res);
    return true;
  }

  function authorized(req) {
    if (!config.apiToken) return true;
    return req.headers.authorization === `Bearer ${config.apiToken}`;
  }

  // ---------------- Handler utama ----------------
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) {
        for (const r of routes) {
          if (r.method !== req.method) continue;
          const m = url.pathname.match(r.re);
          if (!m) continue;
          if (r.write && !authorized(req)) throw new HttpError(401, 'unauthorized');
          const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
          const out = await r.handler(params, req, url, res);
          if (out) send(res, out[0], out[1]);
          return;
        }
        const pathOk = routes.some((r) => r.re.test(url.pathname));
        throw new HttpError(pathOk ? 405 : 404, pathOk ? 'method not allowed' : 'not found');
      }
      if (req.method === 'GET' && serveStatic(url, res)) return;
      throw new HttpError(404, 'not found');
    } catch (e) {
      if (res.headersSent) return res.end();
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      send(res, status, { error: status === 500 ? 'internal error' : e.message });
    }
  };
}
