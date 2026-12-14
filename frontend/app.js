// Dashboard Smart Hydroponics — vanilla JS, data dari REST API + Server-Sent Events.
import { renderLineChart } from './chart.js';

const $ = (id) => document.getElementById(id);
const state = {
  nodes: new Map(),      // id -> node
  selected: null,
  metric: 'ph',
  rangeSec: 3600,
  history: null,
  showAllAlarms: false,
  busy: false,
};

const METRICS = {
  ph: { label: 'pH', unit: '', decimals: 2, band: (c) => [c.phMin, c.phMax] },
  ec: { label: 'EC', unit: 'mS/cm', decimals: 2, band: (c) => [c.ecMin, c.ecMax] },
  tds: { label: 'TDS', unit: 'ppm', decimals: 0, band: (c) => [c.ecMin * 1000 * c.tdsFactor, c.ecMax * 1000 * c.tdsFactor] },
  wt: { label: 'Suhu air', unit: '°C', decimals: 1, band: (c) => [c.wtMin, c.wtMax] },
  at: { label: 'Suhu udara', unit: '°C', decimals: 1, band: () => null },
  rh: { label: 'Kelembapan', unit: '%', decimals: 1, band: () => null },
  lvl: { label: 'Level tandon', unit: '%', decimals: 1, band: (c) => [c.levelRestorePct, 100] },
};

const ALARM_TEXT = {
  PH_LOW: 'pH terlalu rendah', PH_HIGH: 'pH terlalu tinggi',
  EC_LOW: 'EC terlalu rendah (nutrisi kurang)', EC_HIGH: 'EC terlalu tinggi (nutrisi pekat)',
  WTEMP_LOW: 'Suhu air terlalu rendah', WTEMP_HIGH: 'Suhu air terlalu tinggi',
  ATEMP_HIGH: 'Suhu udara terlalu tinggi', HUM_HIGH: 'Kelembapan terlalu tinggi',
  LEVEL_LOW: 'Level tandon rendah', DRY_RUN: 'Pompa diputus: air tandon kurang',
  SENSOR_PH: 'Sensor pH tidak terbaca', SENSOR_EC: 'Sensor EC tidak terbaca',
  SENSOR_WTEMP: 'Sensor suhu air tidak terbaca', SENSOR_AIR: 'Sensor udara tidak terbaca',
  SENSOR_LEVEL: 'Sensor level tidak terbaca', NODE_OFFLINE: 'Node tidak terhubung ke server',
};

// ---------------- API ----------------
const token = () => localStorage.getItem('hydroToken') || '';
async function api(method, path, body) {
  const headers = { 'X-Client': 'dashboard' };
  if (body) headers['Content-Type'] = 'application/json';
  if (token()) headers.Authorization = `Bearer ${token()}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (res.status === 401) {
    askToken('Token akses diperlukan untuk mengubah pengaturan atau mengontrol perangkat.');
    throw new Error('Token akses belum diisi atau salah.');
  }
  if (!res.ok) throw new Error(explainError(res.status, data));
  return data;
}
function explainError(status, data) {
  const e = data?.err || data?.error || '';
  if (status === 409) return 'Node sedang tidak terhubung, perintah tidak dikirim.';
  if (status === 504) return 'Node tidak menjawab dalam 5 detik. Periksa koneksi WiFi node.';
  if (e === 'not in MANUAL mode') return 'Pindah ke mode Manual dulu untuk menyalakan/mematikan perangkat.';
  if (e === 'broker not connected') return 'Server belum terhubung ke broker MQTT.';
  return e ? `Ditolak: ${e}` : `Gagal (HTTP ${status}).`;
}
function askToken(why) {
  const t = prompt(`${why || 'Masukkan token akses (API_TOKEN di server).'}\nKosongkan bila server tidak memakai token.`, token());
  if (t !== null) localStorage.setItem('hydroToken', t.trim());
}

// ---------------- Format ----------------
const fmt = (v, d) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d }));
const ago = (ts) => {
  if (!ts) return 'belum pernah';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return `${s} detik lalu`;
  if (s < 3600) return `${Math.round(s / 60)} menit lalu`;
  return new Date(ts).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
};
const label = (n) => n.name || n.node;
const cur = () => state.nodes.get(state.selected);

// ---------------- Render: tab node ----------------
function renderTabs() {
  const nav = $('nodeTabs');
  nav.innerHTML = '';
  for (const n of state.nodes.values()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-current', String(n.id === state.selected));
    const hasCrit = n.openAlarms?.some((a) => a.severity === 'critical');
    const dot = document.createElement('span');
    dot.className = `dot ${hasCrit ? 'alarm' : n.online ? 'on' : ''}`;
    b.append(dot, document.createTextNode(label(n)));
    b.title = `${n.site}/${n.node} — ${n.online ? 'terhubung' : 'tidak terhubung'}`;
    b.onclick = () => select(n.id);
    nav.appendChild(b);
  }
  $('emptyState').hidden = state.nodes.size > 0;
  $('nodeView').hidden = !state.selected;
}

// ---------------- Render: pembacaan ----------------
function setReading(id, v, d, range) {
  const dd = $(id).parentElement;
  $(id).textContent = fmt(v, d);
  dd.classList.toggle('na', v === null || v === undefined);
  dd.classList.toggle('out', !!range && Number.isFinite(v) && (v < range[0] || v > range[1]));
}

function renderReadings() {
  const n = cur();
  if (!n) return;
  const t = n.latest || {};
  const c = n.config || {};
  $('nodeName').textContent = label(n);
  $('nodeMeta').textContent = `${n.site}/${n.node}, firmware ${n.fw || '?'}, data terakhir ${ago(t.ts || n.lastSeen)}`;
  $('offlineBanner').hidden = n.online;

  // pH
  $('phValue').textContent = fmt(t.ph, 2);
  const hasPh = Number.isFinite(t.ph);
  $('phNeedle').style.display = hasPh ? '' : 'none';
  if (hasPh) $('phNeedle').style.left = `${(Math.min(14, Math.max(0, t.ph)) / 14) * 100}%`;
  if (Number.isFinite(c.phMin)) {
    $('phBand').style.left = `${(c.phMin / 14) * 100}%`;
    $('phBand').style.width = `${((c.phMax - c.phMin) / 14) * 100}%`;
  }
  const v = $('phVerdict');
  if (!hasPh) { v.textContent = 'sensor tidak terbaca'; v.className = 'verdict out'; }
  else if (t.ph < c.phMin) { v.textContent = `di bawah target ${fmt(c.phMin, 1)}–${fmt(c.phMax, 1)}`; v.className = 'verdict out'; }
  else if (t.ph > c.phMax) { v.textContent = `di atas target ${fmt(c.phMin, 1)}–${fmt(c.phMax, 1)}`; v.className = 'verdict out'; }
  else { v.textContent = Number.isFinite(c.phMin) ? `dalam target ${fmt(c.phMin, 1)}–${fmt(c.phMax, 1)}` : ''; v.className = 'verdict'; }

  setReading('ecValue', t.ec, 2, [c.ecMin, c.ecMax]);
  setReading('tdsValue', t.tds, 0, null);
  setReading('wtValue', t.wt, 1, [c.wtMin, c.wtMax]);
  setReading('atValue', t.at, 1, [-Infinity, c.atMax]);
  setReading('rhValue', t.rh, 1, [-Infinity, c.rhMax]);

  // Tandon
  const lvl = Number.isFinite(t.lvl) ? t.lvl : 0;
  $('water').style.height = `${lvl}%`;
  $('water').classList.toggle('low', !!n.state?.dry_run);
  $('lvlValue').textContent = fmt(t.lvl, 0);
  $('tank').setAttribute('aria-label', `Level tandon ${fmt(t.lvl, 0)} persen`);
  if (Number.isFinite(c.levelCutPct)) {
    $('markCut').style.bottom = `${c.levelCutPct}%`;
    $('markRestore').style.bottom = `${c.levelRestorePct}%`;
  }
  $('floatState').textContent = c.useFloatSwitch === false ? 'Saklar pelampung tidak dipakai'
    : t.lvl_low ? 'Saklar pelampung: air di bawah batas aman' : 'Saklar pelampung: aman';
}

// ---------------- Render: kontrol ----------------
function renderControls() {
  const n = cur();
  if (!n) return;
  const s = n.state || {};
  const manual = s.mode === 'MANUAL';
  const canAct = n.online && !state.busy;
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.setAttribute('aria-checked', String(b.dataset.mode === s.mode));
    b.disabled = !canAct;
  }
  const timeout = n.config?.manualTimeoutMin;
  $('modeHint').textContent = manual
    ? `Perangkat dikendalikan dari sini.${timeout ? ` Kembali ke otomatis setelah ${timeout} menit tanpa perintah.` : ''}`
    : 'Pompa mengikuti jadwal; proteksi dry-run selalu aktif.';

  const sw = (id, on) => {
    $(id).setAttribute('aria-checked', String(!!on));
    $(id).disabled = !canAct || !manual;
    $(id).title = manual ? '' : 'Pindah ke mode Manual untuk mengubah';
  };
  sw('pumpSwitch', s.pump);
  sw('aerSwitch', s.aer);
  const pn = $('pumpNote');
  if (s.dry_run) { pn.textContent = 'Ditahan proteksi dry-run: air kurang'; pn.className = 'sw-note warn'; }
  else if (s.interlock) { pn.textContent = 'Menunggu level air terkonfirmasi aman'; pn.className = 'sw-note warn'; }
  else { pn.textContent = s.pump ? 'Menyala' : 'Mati'; pn.className = 'sw-note'; }
  $('aerNote').textContent = s.aer ? 'Menyala' : 'Mati';
}

// ---------------- Alarm ----------------
const ICON = {
  critical: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1 15 14H1L8 1zm-.8 5v4h1.6V6H7.2zm0 5.2v1.6h1.6v-1.6H7.2z"/></svg>',
  warning: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1zm-.8 3.5v5h1.6v-5H7.2zm0 6.3v1.6h1.6v-1.6H7.2z"/></svg>',
};
async function loadAlarms() {
  const n = cur();
  if (!n) return;
  const q = state.showAllAlarms ? `node=${encodeURIComponent(n.id)}&limit=50` : `node=${encodeURIComponent(n.id)}&active=1`;
  const list = await api('GET', `/api/alarms?${q}`);
  const ul = $('alarmList');
  ul.innerHTML = '';
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = state.showAllAlarms ? 'Belum ada riwayat alarm.' : 'Tidak ada alarm aktif. Semua parameter dalam batas.';
    ul.appendChild(li);
    return;
  }
  for (const a of list) {
    const li = document.createElement('li');
    const done = !!a.cleared_at;
    li.className = done ? 'cleared' : '';
    const sevLabel = done ? 'Selesai' : a.severity === 'critical' ? 'Kritis' : 'Peringatan';
    const when = `Mulai ${new Date(a.raised_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}` +
      (done ? `, selesai ${new Date(a.cleared_at).toLocaleTimeString('id-ID', { timeStyle: 'short' })}` : '') +
      (a.acked_at ? `, diketahui oleh ${a.acked_by}` : '');
    li.innerHTML = `<span class="sev ${done ? 'done' : a.severity}">${done ? '' : ICON[a.severity] || ''}${sevLabel}</span>
      <span class="alarm-what"><strong></strong><span></span></span>`;
    li.querySelector('strong').textContent = ALARM_TEXT[a.code] || a.code;
    li.querySelector('.alarm-what span').textContent = when;
    if (!a.acked_at && !done) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Tandai diketahui';
      b.onclick = async () => {
        b.disabled = true;
        try { await api('POST', `/api/alarms/${a.id}/ack`, { by: localStorage.getItem('hydroOperator') || 'operator' }); loadAlarms(); }
        catch (e) { b.disabled = false; $('ctlMsg').textContent = e.message; }
      };
      li.appendChild(b);
    } else li.appendChild(document.createElement('span'));
    ul.appendChild(li);
  }
}

// ---------------- Histori ----------------
async function loadHistory() {
  const n = cur();
  if (!n) return;
  const to = Date.now();
  const from = to - state.rangeSec * 1000;
  const path = `/api/nodes/${n.site}/${n.node}/telemetry?from=${from}&to=${to}`;
  state.history = await api('GET', path);
  $('csvLink').href = `/api/nodes/${n.site}/${n.node}/telemetry.csv?from=${from}&to=${to}`;
  drawChart();
}
function drawChart() {
  const n = cur();
  const h = state.history;
  if (!n || !h) return;
  const mdef = METRICS[state.metric];
  const band = n.config ? mdef.band(n.config) : null;
  renderLineChart($('chart'), {
    points: h.points.map((p) => ({ ts: p.ts, v: p[state.metric] })),
    from: h.from, to: h.to, unit: mdef.unit, label: mdef.label, decimals: mdef.decimals,
    band: band && band.every(Number.isFinite) ? band : null,
    tooltip: $('tooltip'),
  });
  if (!$('chartTable').hidden) drawTable();
}
function drawTable() {
  const mdef = METRICS[state.metric];
  const rows = (state.history?.points || []).slice(-300).reverse();
  const t = document.createElement('table');
  t.innerHTML = `<thead><tr><th scope="col">Waktu</th><th scope="col">${mdef.label}${mdef.unit ? ` (${mdef.unit})` : ''}</th></tr></thead>`;
  const tb = document.createElement('tbody');
  for (const p of rows) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${new Date(p.ts).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</td><td>${fmt(p[state.metric], mdef.decimals)}</td>`;
    tb.appendChild(tr);
  }
  t.appendChild(tb);
  $('chartTable').replaceChildren(t);
}

// ---------------- Pengaturan ----------------
const form = $('cfgForm');
function fillForm(force = false) {
  const c = cur()?.config;
  if (!c) return;
  for (const input of form.elements) {
    if (!input.name || !(input.name in c)) continue;
    if (!force && input.classList.contains('changed')) continue; // jangan timpa yang sedang diedit
    if (input.type === 'checkbox') input.checked = !!c[input.name];
    else input.value = c[input.name];
    input.classList.remove('changed');
  }
}
form.addEventListener('input', (e) => {
  const c = cur()?.config || {};
  const i = e.target;
  const v = i.type === 'checkbox' ? i.checked : Number(i.value);
  i.classList.toggle('changed', v !== c[i.name]);
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const n = cur();
  const patch = {};
  for (const i of form.querySelectorAll('.changed')) {
    if (i.type === 'checkbox') patch[i.name] = i.checked;
    else if (i.value === '' || !Number.isFinite(Number(i.value))) { $('cfgMsg').textContent = `Isi angka yang valid untuk "${i.parentElement.firstChild.textContent.trim()}".`; $('cfgMsg').className = 'msg err'; return; }
    else patch[i.name] = Number(i.value);
  }
  if (!Object.keys(patch).length) { $('cfgMsg').textContent = 'Belum ada nilai yang diubah.'; $('cfgMsg').className = 'msg'; return; }
  $('cfgMsg').textContent = 'Mengirim ke node…'; $('cfgMsg').className = 'msg';
  try {
    await api('PUT', `/api/nodes/${n.site}/${n.node}/config`, patch);
    $('cfgMsg').textContent = `Tersimpan di node (${Object.keys(patch).length} nilai).`;
    form.querySelectorAll('.changed').forEach((i) => i.classList.remove('changed'));
  } catch (err) {
    $('cfgMsg').textContent = err.message; $('cfgMsg').className = 'msg err';
  }
});
$('cfgReload').onclick = async () => {
  const n = cur();
  try { await api('POST', `/api/nodes/${n.site}/${n.node}/commands`, { cmd: 'get_config' }); fillForm(true); $('cfgMsg').textContent = 'Nilai dimuat ulang dari node.'; $('cfgMsg').className = 'msg'; }
  catch (err) { $('cfgMsg').textContent = err.message; $('cfgMsg').className = 'msg err'; }
};

// ---------------- Aksi kontrol ----------------
async function command(path, body, el) {
  const n = cur();
  state.busy = true;
  el?.classList.add('pending');
  renderControls();
  $('ctlMsg').textContent = 'Mengirim perintah…'; $('ctlMsg').className = 'msg';
  try {
    const r = await api('PUT', `/api/nodes/${n.site}/${n.node}/${path}`, body);
    $('ctlMsg').textContent = r.err === 'pump interlocked (dry-run)'
      ? 'Perintah diterima, tetapi pompa ditahan proteksi dry-run sampai air cukup.' : 'Perintah dijalankan node.';
  } catch (e) {
    $('ctlMsg').textContent = e.message; $('ctlMsg').className = 'msg err';
  } finally {
    state.busy = false;
    el?.classList.remove('pending');
    renderControls();
  }
}
for (const b of document.querySelectorAll('[data-mode]')) {
  b.onclick = () => b.getAttribute('aria-checked') !== 'true' && command('mode', { mode: b.dataset.mode }, b);
}
$('pumpSwitch').onclick = (e) => command('outputs/pump', { on: e.currentTarget.getAttribute('aria-checked') !== 'true' }, e.currentTarget);
$('aerSwitch').onclick = (e) => command('outputs/aerator', { on: e.currentTarget.getAttribute('aria-checked') !== 'true' }, e.currentTarget);

// ---------------- Filter histori ----------------
$('metricSel').onchange = (e) => { state.metric = e.target.value; drawChart(); };
for (const b of document.querySelectorAll('[data-range]')) {
  b.onclick = () => {
    state.rangeSec = Number(b.dataset.range);
    document.querySelectorAll('[data-range]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    loadHistory();
  };
}
$('tableToggle').onclick = (e) => {
  const show = $('chartTable').hidden;
  $('chartTable').hidden = !show;
  e.currentTarget.setAttribute('aria-expanded', String(show));
  e.currentTarget.textContent = show ? 'Sembunyikan tabel' : 'Tampilkan tabel';
  if (show) drawTable();
};
$('alarmAll').onchange = (e) => { state.showAllAlarms = e.target.checked; loadAlarms(); };
$('tokenBtn').onclick = () => askToken();
window.addEventListener('resize', () => drawChart());

// ---------------- Data & real-time ----------------
function select(id) {
  state.selected = id;
  history.replaceState(null, '', `#${id}`);
  renderTabs();
  renderReadings();
  renderControls();
  fillForm(true);
  loadAlarms().catch(() => {});
  loadHistory().catch(() => {});
}

async function loadNodes() {
  const list = await api('GET', '/api/nodes');
  state.nodes = new Map(list.map((n) => [n.id, n]));
  const want = decodeURIComponent(location.hash.slice(1));
  if (!state.selected || !state.nodes.has(state.selected)) {
    state.selected = state.nodes.has(want) ? want : list[0]?.id || null;
  }
  if (state.selected) select(state.selected);
  else renderTabs();
}

function connectStream() {
  const es = new EventSource('/api/stream');
  const on = (type, fn) => es.addEventListener(type, (e) => fn(JSON.parse(e.data)));
  const setBroker = (ok, text) => { $('brokerState').textContent = text; $('brokerState').className = `pill ${ok ? 'ok' : 'bad'}`; };
  es.onopen = () => api('GET', '/api/health').then((h) => setBroker(h.broker, h.broker ? 'Server terhubung' : 'Broker MQTT terputus')).catch(() => {});
  es.onerror = () => setBroker(false, 'Server tidak terjangkau');
  on('broker', (d) => setBroker(d.connected, d.connected ? 'Server terhubung' : 'Broker MQTT terputus'));
  on('telemetry', (d) => {
    const n = state.nodes.get(d.nodeId);
    if (!n) return loadNodes();
    n.latest = d; n.lastSeen = Date.now();
    if (d.nodeId === state.selected) renderReadings();
  });
  on('state', (d) => {
    const n = state.nodes.get(d.nodeId);
    if (!n) return;
    n.state = d.state;
    if (d.nodeId === state.selected) { renderControls(); renderReadings(); }
  });
  on('status', (d) => {
    const n = state.nodes.get(d.nodeId);
    if (!n) return loadNodes();
    n.online = d.online;
    renderTabs();
    if (d.nodeId === state.selected) { renderReadings(); renderControls(); }
  });
  on('config', (d) => {
    const n = state.nodes.get(d.nodeId);
    if (!n) return;
    n.config = d.config;
    if (d.nodeId === state.selected) { fillForm(); renderReadings(); drawChart(); }
  });
  on('alarm', (a) => {
    const n = state.nodes.get(a.node_id);
    if (n) {
      n.openAlarms = (n.openAlarms || []).filter((x) => x.id !== a.id);
      if (!a.cleared_at) n.openAlarms.push(a);
      renderTabs();
    }
    if (a.node_id === state.selected) loadAlarms().catch(() => {});
  });
}

loadNodes().catch((e) => { $('emptyState').hidden = false; $('emptyState').textContent = `Tidak bisa memuat data dari server: ${e.message}`; });
connectStream();
setInterval(() => loadHistory().catch(() => {}), 60000);
setInterval(() => cur() && renderReadings(), 15000); // segarkan teks "data terakhir … lalu"
