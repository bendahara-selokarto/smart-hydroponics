// Grafik garis SVG ringan (tanpa library, agar dashboard berjalan offline).
// Satu besaran per grafik + pita setpoint; crosshair & tooltip saat hover/sentuh.
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

function niceTicks(min, max, count = 5) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks, step };
}

const fmtTime = (ts, spanMs) => {
  const d = new Date(ts);
  if (spanMs > 2 * 86400e3) return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
};

/**
 * @param {HTMLElement} host
 * @param {{points:{ts:number,v:number|null}[], from:number, to:number, unit:string, label:string,
 *          decimals:number, band?:[number,number]|null, tooltip:HTMLElement}} o
 */
export function renderLineChart(host, o) {
  host.innerHTML = '';
  const W = host.clientWidth || 600;
  const H = host.clientHeight || 300;
  const m = { l: 48, r: 16, t: 16, b: 28 };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Grafik ${o.label}` }, host);

  const vals = o.points.map((p) => p.v).filter((v) => v !== null && Number.isFinite(v));
  if (!vals.length) {
    const t = el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'chart-empty' }, svg);
    t.textContent = 'Belum ada data pada rentang ini.';
    return;
  }
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (o.band) { lo = Math.min(lo, o.band[0]); hi = Math.max(hi, o.band[1]); }
  const pad = (hi - lo) * 0.08 || 1;
  const y = niceTicks(lo - pad, hi + pad);
  const X = (ts) => m.l + ((ts - o.from) / (o.to - o.from)) * (W - m.l - m.r);
  const Y = (v) => m.t + (1 - (v - y.lo) / (y.hi - y.lo)) * (H - m.t - m.b);

  // grid + sumbu Y
  for (const t of y.ticks) {
    el('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), class: 'grid-line' }, svg);
    const lbl = el('text', { x: m.l - 8, y: Y(t) + 4, 'text-anchor': 'end', class: 'axis' }, svg);
    lbl.textContent = t.toLocaleString('id-ID', { maximumFractionDigits: 2 });
  }
  // sumbu X
  const nx = Math.max(2, Math.floor((W - m.l - m.r) / 110));
  for (let i = 0; i <= nx; i++) {
    const ts = o.from + ((o.to - o.from) * i) / nx;
    const lbl = el('text', { x: X(ts), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === nx ? 'end' : 'middle', class: 'axis' }, svg);
    lbl.textContent = fmtTime(ts, o.to - o.from);
  }
  // pita setpoint
  if (o.band) {
    el('rect', { x: m.l, width: W - m.l - m.r, y: Y(o.band[1]), height: Math.max(0, Y(o.band[0]) - Y(o.band[1])), class: 'band' }, svg);
    for (const b of o.band) el('line', { x1: m.l, x2: W - m.r, y1: Y(b), y2: Y(b), class: 'band-edge' }, svg);
  }
  // garis data; celah > 3x interval median = data hilang (node offline) -> putus
  const pts = o.points.filter((p) => p.v !== null && Number.isFinite(p.v));
  const gaps = pts.slice(1).map((p, i) => p.ts - pts[i].ts).sort((a, b) => a - b);
  const gapLimit = (gaps[Math.floor(gaps.length / 2)] || 60e3) * 3;
  let d = '';
  pts.forEach((p, i) => {
    const jump = i === 0 || p.ts - pts[i - 1].ts > gapLimit;
    d += `${jump ? 'M' : 'L'}${X(p.ts).toFixed(1)},${Y(p.v).toFixed(1)}`;
  });
  el('path', { d, class: 'series' }, svg);

  // hover layer
  const cross = el('line', { y1: m.t, y2: H - m.b, class: 'cross', visibility: 'hidden' }, svg);
  const dot = el('circle', { r: 4.5, class: 'hover-dot', visibility: 'hidden' }, svg);
  const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }, svg);
  const tip = o.tooltip;
  const hide = () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const ts = o.from + ((px - m.l) / (W - m.l - m.r)) * (o.to - o.from);
    let best = pts[0];
    for (const p of pts) if (Math.abs(p.ts - ts) < Math.abs(best.ts - ts)) best = p;
    cross.setAttribute('x1', X(best.ts)); cross.setAttribute('x2', X(best.ts));
    dot.setAttribute('cx', X(best.ts)); dot.setAttribute('cy', Y(best.v));
    cross.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.textContent = `${new Date(best.ts).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}   ${o.label} ${best.v.toFixed(o.decimals)} ${o.unit}`;
    const tx = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
    tip.style.left = `${tx}px`;
    tip.style.top = `${ev.clientY - 40}px`;
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', hide);
}
