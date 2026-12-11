/*!
 * chemspace-atlas, the drawing. Functions from numbers to canvas calls, written against a plain 2D context, so Node can run
 * them against a recording stand-in and check what would have been drawn. No DOM here. MIT licence.
 */
import { BINS, SLOTS, MISSING, toScreen, toMap } from './core.js';

export const MARGIN = Object.freeze({ l: 50, r: 12, t: 10, b: 32 });

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function num(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return 'n/a';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a < 1e-3 || a >= 1e5) return v.toExponential(2);
  return String(Number(v.toPrecision(3)));
}

function niceStep(span, target = 6) {
  const raw = span / target, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag;
}

/** Tick values inside [lo, hi], multiples of a round step. */
export function ticks(lo, hi) {
  if (!(hi > lo)) return [];
  const step = niceStep(hi - lo);
  const out = [];
  const first = Math.ceil(lo / step - 1e-9);
  for (let k = 0; k < 40; k++) {
    const v = Number(((first + k) * step).toPrecision(12));
    if (v > hi + step * 1e-9) break;
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

// ---- colours -------------------------------------------------------------------------------------------------------

export const THEMES = Object.freeze({
  dark: {
    text: '#e1e8f2', muted: '#93a3ba', rule: '#2b3d57', point: '#7aa2f7', ghost: 'rgba(147,163,186,0.14)', missing: 'rgba(147,163,186,0.6)', other: '#8a97ab',
    selection: 'rgba(255,255,255,0.5)', accent: '#e8cf5a', lasso: 'rgba(232,207,90,0.18)', compare: '#8fd3ff',
    marks: ['#ff6b6b', '#ffd166', '#06d6a0', '#c77dff', '#4dd0e1', '#ffab91', '#aed581', '#f48fb1'],
    ramp: ['#4a58d8', '#3f7ad6', '#2f9bc9', '#27b3b0', '#4cc78e', '#8bd76a', '#c9df5a', '#f4e75c', '#fff59d'],
  },
  light: {
    text: '#0e1726', muted: '#51627b', rule: '#cdd6e3', point: '#2c54c9', ghost: 'rgba(81,98,123,0.12)', missing: 'rgba(81,98,123,0.55)', other: '#8a9ab2',
    selection: 'rgba(0,0,0,0.4)', accent: '#8f7a10', lasso: 'rgba(143,122,16,0.15)', compare: '#0b5cad',
    marks: ['#c0392b', '#b36b00', '#0b8a64', '#7b3fb5', '#00838f', '#bf5b3b', '#4c7a1b', '#ad1457'],
    ramp: ['#440154', '#472d7b', '#3b528b', '#2c728e', '#21918c', '#28ae80', '#5ec962', '#addc30', '#fde725'],
  },
});
/** Eight colours for categories, chosen to stay apart for the common kinds of colour-blindness (Okabe and Ito). */
export const CATEGORY_COLORS = Object.freeze(['#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7', '#56B4E9', '#F0E442', '#8C564B']);

const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/** `bins` colours spread evenly over the stops, as 'rgb(r,g,b)' texts. */
export function rampColors(stops, bins = BINS) {
  const c = stops.map(rgb);
  return Array.from({ length: bins }, (_, i) => {
    const t = bins === 1 ? 0 : (i / (bins - 1)) * (c.length - 1), k = Math.min(c.length - 2, Math.floor(t)), f = t - k;
    const m = [0, 1, 2].map((j) => Math.round(c[k][j] + (c[k + 1][j] - c[k][j]) * f));
    return `rgb(${m[0]},${m[1]},${m[2]})`;
  });
}

/** The colour of every slot of a colour spec: an array indexed by slot, with `other` and `missing` as properties. */
export function slotColors(theme, spec) {
  const t = THEMES[theme];
  if (spec.kind === 'number') return { list: rampColors(t.ramp), other: t.other, missing: t.missing };
  if (spec.kind === 'category') return { list: [...CATEGORY_COLORS, t.other], other: t.other, missing: t.missing };
  return { list: [t.point], other: t.other, missing: t.missing };
}

/** What the legend needs: a gradient and its two ends, or the categories with their colours and counts among the points where `mask` is 1. */
export function legendFor(spec, theme, mask = null) {
  const t = THEMES[theme];
  if (spec.kind === 'none') return { kind: 'none' };
  const n = new Array(256).fill(0);
  let none = 0;
  for (let i = 0; i < spec.slot.length; i++) {
    if (mask !== null && !mask[i]) continue;
    if (spec.slot[i] === MISSING) none++; else n[spec.slot[i]]++;
  }
  if (spec.kind === 'number') {
    const stops = rampColors(t.ramp, 9);
    return { kind: 'number', gradient: `linear-gradient(to right, ${stops.join(', ')})`, domain: spec.domain, clipped: spec.clipped, missing: { label: 'no value', color: t.missing, n: none } };
  }
  const items = spec.categories.slice(0, SLOTS).map((label, k) => ({ label, color: CATEGORY_COLORS[k], n: n[k] }));
  if (spec.other > 0) items.push({ label: `${spec.other} other categories`, color: t.other, n: n[SLOTS] });
  return { kind: 'category', items, missing: { label: 'no value', color: t.missing, n: none } };
}

// ---- the frame -----------------------------------------------------------------------------------------------------

export const plotRect = (w, h) => ({ x0: MARGIN.l, y0: MARGIN.t, x1: w - MARGIN.r, y1: h - MARGIN.b });

/**
 * Draw the points and the axes. `mask` (1 for a point that passes the filters) may be null; points that do not pass are drawn
 * faintly when `ghost` is true and not at all otherwise. Returns { drawn, ghosts }, the counts put on the canvas.
 */
export function drawBase(ctx, { w, h, atlas, view, mask = null, spec, size = 2.5, theme = 'dark', ghost = true }) {
  const t = THEMES[theme];
  const r = plotRect(w, h);
  ctx.clearRect(0, 0, w, h);
  // axes and grid
  const [mx0, my1] = toMap(view, w, h, r.x0, r.y0), [mx1, my0] = toMap(view, w, h, r.x1, r.y1);
  ctx.save();
  ctx.font = '11px system-ui, sans-serif';
  ctx.lineWidth = 1;
  ctx.strokeStyle = t.rule;
  ctx.fillStyle = t.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const v of ticks(mx0, mx1)) {
    const [sx] = toScreen(view, w, h, v, 0);
    ctx.beginPath(); ctx.moveTo(sx, r.y0); ctx.lineTo(sx, r.y1); ctx.stroke();
    ctx.fillText(num(v), sx, r.y1 + 4);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const v of ticks(my0, my1)) {
    const [, sy] = toScreen(view, w, h, 0, v);
    ctx.beginPath(); ctx.moveTo(r.x0, sy); ctx.lineTo(r.x1, sy); ctx.stroke();
    ctx.fillText(num(v), r.x0 - 5, sy);
  }
  ctx.strokeStyle = t.muted;
  ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.fillStyle = t.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(atlas.axes[0], (r.x0 + r.x1) / 2, h - 2);
  ctx.translate(12, (r.y0 + r.y1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'top';
  ctx.fillText(atlas.axes[1], 0, 0);
  ctx.restore();

  // points
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.clip();
  const half = size / 2, pad = size;
  const sxs = new Float32Array(atlas.n), sys = new Float32Array(atlas.n);
  const slotOf = new Uint8Array(atlas.n);
  const counts = new Int32Array(256);
  let ghosts = 0;
  const colors = slotColors(theme, spec);
  if (ghost && mask !== null) {
    ctx.fillStyle = t.ghost;
    for (let i = 0; i < atlas.n; i++) {
      if (mask[i]) continue;
      const [sx, sy] = toScreen(view, w, h, atlas.x[i], atlas.y[i]);
      if (sx < r.x0 - pad || sx > r.x1 + pad || sy < r.y0 - pad || sy > r.y1 + pad) continue;
      ctx.fillRect(sx - half, sy - half, size, size);
      ghosts++;
    }
  }
  const idx = [];
  for (let i = 0; i < atlas.n; i++) {
    if (mask !== null && !mask[i]) continue;
    const [sx, sy] = toScreen(view, w, h, atlas.x[i], atlas.y[i]);
    if (sx < r.x0 - pad || sx > r.x1 + pad || sy < r.y0 - pad || sy > r.y1 + pad) continue;
    sxs[i] = sx; sys[i] = sy;
    const s = spec.kind === 'none' ? 0 : spec.slot[i];
    slotOf[i] = s;
    counts[s]++;
    idx.push(i);
  }
  // a counting sort by slot, so that the fill colour changes at most once for each slot
  const first = new Int32Array(257);
  for (let s = 0; s < 256; s++) first[s + 1] = first[s] + counts[s];
  const fill = first.slice(0, 256), sorted = new Int32Array(idx.length);
  for (const i of idx) sorted[fill[slotOf[i]]++] = i;
  let drawn = 0;
  for (const s of [MISSING, ...Array.from({ length: 255 }, (_, k) => k)]) {
    if (first[s + 1] === first[s]) continue;
    ctx.fillStyle = s === MISSING ? colors.missing : colors.list[s] ?? colors.other;
    for (let p = first[s]; p < first[s + 1]; p++) { const i = sorted[p]; ctx.fillRect(sxs[i] - half, sys[i] - half, size, size); drawn++; }
  }
  ctx.restore();
  return { drawn, ghosts };
}

// ---- marks, selection, hover, query, lasso -------------------------------------------------------------------------

const SHAPES = ['ring', 'diamond', 'triangle', 'square'];
export const markShape = (k) => SHAPES[k % SHAPES.length];

function shapePath(ctx, shape, x, y, rad) {
  ctx.beginPath();
  if (shape === 'ring') ctx.arc(x, y, rad, 0, Math.PI * 2);
  else if (shape === 'diamond') { ctx.moveTo(x, y - rad); ctx.lineTo(x + rad, y); ctx.lineTo(x, y + rad); ctx.lineTo(x - rad, y); ctx.closePath(); }
  else if (shape === 'triangle') { ctx.moveTo(x, y - rad); ctx.lineTo(x + rad, y + rad * 0.8); ctx.lineTo(x - rad, y + rad * 0.8); ctx.closePath(); }
  else ctx.rect(x - rad, y - rad, rad * 2, rad * 2);
}
function starPath(ctx, x, y, rad) {
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 === 0 ? rad : rad * 0.45;
    if (k === 0) ctx.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a)); else ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
  }
  ctx.closePath();
}

/**
 * Draw what sits on top of the points: the selection, the marked sets (each with its own shape and colour), the query and its
 * nearest points, the point under the pointer, and the lasso being drawn. `marks` is [{ indices, shape, color }] (only points
 * where `mask` is 1 are drawn), `query` is { x, y } or null, `neighbours` a list of point indices, `lasso` a flat list of
 * screen coordinates. Returns { selected, marked: [count drawn for each mark] }.
 */
export function drawOverlay(ctx, { w, h, atlas, view, mask = null, theme = 'dark', size = 2.5, selected = null, marks = [], query = null, neighbours = [], compare = null, hover = -1, lasso = null }) {
  const t = THEMES[theme];
  const r = plotRect(w, h);
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.clip();
  const inside = (sx, sy, pad) => sx >= r.x0 - pad && sx <= r.x1 + pad && sy >= r.y0 - pad && sy <= r.y1 + pad;
  let nSel = 0;
  if (selected && selected.length) {
    ctx.fillStyle = t.selection;
    const big = size + 3;
    for (const i of selected) {
      if (mask !== null && !mask[i]) continue;
      const [sx, sy] = toScreen(view, w, h, atlas.x[i], atlas.y[i]);
      if (!inside(sx, sy, big)) continue;
      ctx.fillRect(sx - big / 2, sy - big / 2, big, big);
      nSel++;
    }
  }
  const markedCounts = [];
  for (const m of marks) {
    let c = 0;
    ctx.lineJoin = 'round';
    for (const i of m.indices) {
      if (mask !== null && !mask[i]) continue;
      const [sx, sy] = toScreen(view, w, h, atlas.x[i], atlas.y[i]);
      if (!inside(sx, sy, 8)) continue;
      shapePath(ctx, m.shape, sx, sy, size + 3.5);
      ctx.lineWidth = 3.4; ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.stroke();
      ctx.lineWidth = 1.8; ctx.strokeStyle = m.color; ctx.stroke();
      c++;
    }
    markedCounts.push(c);
  }
  if (query) {
    const [qx, qy] = toScreen(view, w, h, query.x, query.y);
    ctx.lineWidth = 1; ctx.strokeStyle = t.accent;
    ctx.setLineDash([3, 3]);
    for (const i of neighbours) {
      const [sx, sy] = toScreen(view, w, h, atlas.x[i], atlas.y[i]);
      ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(sx, sy); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.lineWidth = 1.5; ctx.strokeStyle = t.text; ctx.fillStyle = t.accent;
    starPath(ctx, qx, qy, 9);
    ctx.fill(); ctx.stroke();
  }
  let nCompared = 0;
  if (compare && compare.from >= 0 && compare.from < atlas.n) {
    // The nearest points of one point in the original space: a line to each and a filled dot on it. The nearest points on the
    // map: a ring each. A point with a line and a ring is a neighbour the map kept; a line alone is one it lost; a ring alone
    // is one it made up.
    const [fx, fy] = toScreen(view, w, h, atlas.x[compare.from], atlas.y[compare.from]);
    ctx.lineWidth = 1.5; ctx.strokeStyle = t.compare; ctx.fillStyle = t.compare;
    for (const j of compare.original) {
      if (!(j >= 0 && j < atlas.n)) continue;
      const [sx, sy] = toScreen(view, w, h, atlas.x[j], atlas.y[j]);
      ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(sx, sy); ctx.stroke();
      ctx.beginPath(); ctx.arc(sx, sy, size + 1.5, 0, Math.PI * 2); ctx.fill();
      nCompared++;
    }
    ctx.lineWidth = 1.6; ctx.strokeStyle = t.text;
    for (const j of compare.map) {
      if (!(j >= 0 && j < atlas.n)) continue;
      const [sx, sy] = toScreen(view, w, h, atlas.x[j], atlas.y[j]);
      ctx.beginPath(); ctx.arc(sx, sy, size + 5, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.lineWidth = 2; ctx.strokeStyle = t.text; ctx.fillStyle = t.compare;
    ctx.beginPath(); ctx.arc(fx, fy, size + 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  if (hover >= 0 && hover < atlas.n && (mask === null || mask[hover])) {
    const [sx, sy] = toScreen(view, w, h, atlas.x[hover], atlas.y[hover]);
    ctx.lineWidth = 1.6; ctx.strokeStyle = t.text;
    ctx.beginPath(); ctx.arc(sx, sy, size + 5, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
  if (lasso && lasso.length >= 4) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lasso[0], lasso[1]);
    for (let k = 2; k < lasso.length; k += 2) ctx.lineTo(lasso[k], lasso[k + 1]);
    ctx.closePath();
    ctx.fillStyle = t.lasso; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = t.accent; ctx.setLineDash([5, 4]); ctx.stroke();
    ctx.restore();
  }
  return { selected: nSel, marked: markedCounts, compared: nCompared };
}
