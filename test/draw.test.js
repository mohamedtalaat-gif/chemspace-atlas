import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAtlas, buildAtlas, colorSpec, applyFilters, fitView, toScreen, MISSING, BINS } from '../src/core.js';
import { MARGIN, esc, num, ticks, THEMES, CATEGORY_COLORS, rampColors, slotColors, legendFor, plotRect, drawBase, drawOverlay, markShape } from '../src/draw.js';

/** A stand-in for a 2D canvas context: it records every call and every property that is set. */
function fakeCtx() {
  const calls = [];
  const props = {};
  return new Proxy({}, {
    get(_, k) { if (k === 'calls') return calls; if (k in props) return props[k]; return (...a) => { calls.push([k, ...a]); }; },
    set(_, k, v) { props[k] = v; calls.push([`set ${k}`, v]); return true; },
  });
}
const nums = (calls) => calls.flatMap((c) => c.slice(1).filter((v) => typeof v === 'number'));

const DOC = {
  ids: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], x: [0, 1, 2, 0, 1, 2, 0, 3], y: [0, 0, 0, 1, 1, 1, 2, 3],
  columns: { score: { type: 'number', values: [1, 2, 3, null, 5, 6, 7, 8] }, klass: { type: 'category', categories: ['hi', 'lo'], values: ['hi', 'lo', 'hi', null, 'lo', 'hi', 'lo', 'hi'] } },
  marks: { seen: { ids: ['c', 'a'] }, plan: { ids: ['h'] } },
};
const atlas = () => buildAtlas(validateAtlas(structuredClone(DOC)).doc);
const W = 300, H = 200;

test('escaping makes text safe to put into markup', () => {
  assert.equal(esc('<b a="1" b=\'2\'>&'), '&lt;b a=&quot;1&quot; b=&#39;2&#39;&gt;&amp;');
  assert.equal(esc(5), '5');
  assert.equal(esc(null), 'null');
});

test('number formatting for ticks and legends: three significant digits, exponent for the very small and very large', () => {
  assert.equal(num(0), '0');
  assert.equal(num(1.23456), '1.23');
  assert.equal(num(-1500), '-1500');
  assert.equal(num(0.00012), '1.20e-4');
  assert.equal(num(123456), '1.23e+5');
  assert.equal(num(null), 'n/a');
  assert.equal(num(NaN), 'n/a');
});

test('ticks are multiples of a round step inside the range, without the drift of repeated addition', () => {
  assert.deepEqual(ticks(0, 10), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(ticks(0.1, 0.7), [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);
  assert.deepEqual(ticks(-5, 5), [-4, -2, 0, 2, 4]); // span 10 gives a raw step of 1.67, which rounds to 2
  assert.ok(ticks(-5, 5).every((v) => !Object.is(v, -0)), 'no negative zero');
  assert.deepEqual(ticks(5, 5), []);
  assert.deepEqual(ticks(2, 1), []);
  assert.deepEqual(ticks(NaN, 1), []);
  assert.deepEqual(ticks(-1.3, 0.2), [-1.2, -1, -0.8, -0.6, -0.4, -0.2, 0, 0.2]); // span 1.5 gives a raw step of 0.25, which rounds to 0.2
  assert.deepEqual(ticks(0, 3), [0, 0.5, 1, 1.5, 2, 2.5, 3]);
  for (const [lo, hi] of [[0, 1e9], [-1e-9, 1e-9], [1e6, 1e6 + 1], [-1234.5, 99999.9], [0, 3]]) {
    const t = ticks(lo, hi);
    assert.ok(t.length >= 2 && t.length <= 40, `${lo} ${hi}: ${t.length}`);
    assert.ok(t.every((v) => v >= lo - 1e-9 * (hi - lo) && v <= hi + 1e-9 * (hi - lo)), `${lo} ${hi}`);
    assert.ok(t.every((v, i) => i === 0 || v > t[i - 1]));
  }
});

test('the colour ramp has the stops at its ends, even steps between, and rounds to whole numbers', () => {
  assert.deepEqual(rampColors(['#000000', '#ffffff'], 3), ['rgb(0,0,0)', 'rgb(128,128,128)', 'rgb(255,255,255)']);
  assert.deepEqual(rampColors(['#ff0000', '#00ff00', '#0000ff'], 3), ['rgb(255,0,0)', 'rgb(0,255,0)', 'rgb(0,0,255)']);
  assert.deepEqual(rampColors(['#102030', '#405060'], 1), ['rgb(16,32,48)']);
  for (const theme of ['dark', 'light']) {
    const r = rampColors(THEMES[theme].ramp);
    assert.equal(r.length, BINS);
    assert.ok(r.every((c) => /^rgb\(\d{1,3},\d{1,3},\d{1,3}\)$/.test(c)));
    assert.equal(new Set(r).size > 50, true, 'nearly every step has a colour of its own');
  }
});

test('both themes define the same colours, every colour is well formed, and the eight category colours differ', () => {
  assert.deepEqual(Object.keys(THEMES.dark).sort(), Object.keys(THEMES.light).sort());
  for (const [name, t] of Object.entries(THEMES)) {
    assert.equal(t.marks.length, 8, name);
    assert.equal(t.ramp.length, 9, name);
    for (const c of [...t.marks, ...t.ramp, t.text, t.muted, t.rule, t.point, t.other, t.accent]) assert.match(c, /^#[0-9a-f]{6}$/i, `${name} ${c}`);
    for (const c of [t.ghost, t.missing, t.selection, t.lasso]) assert.match(c, /^rgba\(\d+,\d+,\d+,[\d.]+\)$/, `${name} ${c}`);
    assert.equal(new Set(t.marks).size, 8);
  }
  assert.equal(CATEGORY_COLORS.length, 8);
  assert.equal(new Set(CATEGORY_COLORS).size, 8);
  assert.ok(Object.isFrozen(THEMES) && Object.isFrozen(CATEGORY_COLORS));
});

test('the colours of the slots: a ramp for a number, nine for a category (the ninth is the shared colour), one for no colouring', () => {
  const a = atlas();
  const num1 = slotColors('dark', colorSpec(a, 'score'));
  assert.equal(num1.list.length, BINS);
  const cat = slotColors('light', colorSpec(a, 'klass'));
  assert.equal(cat.list.length, 9);
  assert.equal(cat.list[8], THEMES.light.other);
  assert.deepEqual(slotColors('dark', colorSpec(a, null)).list, [THEMES.dark.point]);
  assert.equal(cat.missing, THEMES.light.missing);
});

test('the legend: nothing, a gradient with its two ends, or the categories with their counts among the points that pass the filters', () => {
  const a = atlas();
  assert.deepEqual(legendFor(colorSpec(a, null), 'dark'), { kind: 'none' });
  const n = legendFor(colorSpec(a, 'score'), 'dark');
  assert.equal(n.kind, 'number');
  assert.match(n.gradient, /^linear-gradient\(to right, rgb\(/);
  assert.deepEqual(n.domain, [1, 8]);
  assert.deepEqual(n.clipped, { low: 0, high: 0 });
  assert.deepEqual(n.missing, { label: 'no value', color: THEMES.dark.missing, n: 1 }, 'the point with no score is counted');
  assert.equal(legendFor(colorSpec(a, 'score'), 'dark', Uint8Array.from([1, 1, 1, 0, 1, 1, 1, 1])).missing.n, 0, 'and not when it fails the filters');
  const c = legendFor(colorSpec(a, 'klass'), 'dark');
  assert.deepEqual(c.items.map((i) => [i.label, i.n]), [['hi', 4], ['lo', 3]]);
  assert.deepEqual(c.items.map((i) => i.color), CATEGORY_COLORS.slice(0, 2));
  assert.deepEqual(c.missing, { label: 'no value', color: THEMES.dark.missing, n: 1 });
  const m = legendFor(colorSpec(a, 'klass'), 'dark', Uint8Array.from([1, 1, 0, 0, 0, 0, 0, 0]));
  assert.deepEqual(m.items.map((i) => i.n), [1, 1]);
  assert.equal(m.missing.n, 0);
  const cats = Array.from({ length: 11 }, (_, i) => `c${i}`);
  const big = buildAtlas(validateAtlas({ ids: cats.map((x) => `p${x}`), x: cats.map((_, i) => i), y: cats.map(() => 0), columns: { v: { type: 'category', categories: cats, values: cats } } }).doc);
  const bl = legendFor(colorSpec(big, 'v'), 'dark');
  assert.equal(bl.items.length, 9);
  assert.deepEqual(bl.items[8], { label: '3 other categories', color: THEMES.dark.other, n: 3 });
});

test('the plot area leaves room for the labels', () => {
  assert.deepEqual(plotRect(300, 200), { x0: MARGIN.l, y0: MARGIN.t, x1: 300 - MARGIN.r, y1: 200 - MARGIN.b });
});

test('drawBase puts every visible point on the canvas once, inside the plot area, with no number that is not finite', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const ctx = fakeCtx();
  const r = drawBase(ctx, { w: W, h: H, atlas: a, view, spec: colorSpec(a, 'score'), size: 4 });
  assert.deepEqual(r, { drawn: 8, ghosts: 0 });
  const rects = ctx.calls.filter((c) => c[0] === 'fillRect');
  assert.equal(rects.length, 8);
  const pr = plotRect(W, H);
  for (const [, x, y, w, h] of rects) {
    assert.equal(w, 4); assert.equal(h, 4);
    assert.ok(x + 2 >= pr.x0 && x + 2 <= pr.x1 && y + 2 >= pr.y0 && y + 2 <= pr.y1, `${x} ${y}`);
  }
  assert.ok(nums(ctx.calls).every(Number.isFinite), 'a number that is not finite reached the canvas');
  assert.ok(ctx.calls.some((c) => c[0] === 'clip'), 'the points are clipped to the plot area');
  assert.equal(ctx.calls.filter((c) => c[0] === 'save').length, ctx.calls.filter((c) => c[0] === 'restore').length, 'every save has its restore');
});

test('the points are placed where the view says, one scale on both axes', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const ctx = fakeCtx();
  drawBase(ctx, { w: W, h: H, atlas: a, view, spec: colorSpec(a, null), size: 2 });
  const rects = ctx.calls.filter((c) => c[0] === 'fillRect').map((c) => [c[1] + 1, c[2] + 1]);
  const want = Array.from({ length: a.n }, (_, i) => toScreen(view, W, H, a.x[i], a.y[i]));
  const key = (p) => p.map((v) => v.toFixed(3)).join(',');
  assert.deepEqual(rects.map(key).sort(), want.map(key).sort());
  // the grid of the first six points is square on the screen: equal steps in x and in y
  const [a0, b0, , d0] = want;
  assert.ok(Math.abs((b0[0] - a0[0]) - (a0[1] - d0[1])) < 1e-9);
});

test('colours change at most once for each colour slot, and a point with no value is drawn first', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const ctx = fakeCtx();
  drawBase(ctx, { w: W, h: H, atlas: a, view, spec: colorSpec(a, 'klass'), size: 3 });
  const seq = [];
  let last = null;
  for (const c of ctx.calls) {
    if (c[0] === 'set fillStyle') last = c[1];
    else if (c[0] === 'fillRect' && last !== null) { if (seq.at(-1)?.[0] !== last) seq.push([last, 0]); seq.at(-1)[1]++; }
  }
  const t = THEMES.dark;
  const point = seq.filter((s) => [t.missing, CATEGORY_COLORS[0], CATEGORY_COLORS[1]].includes(s[0]));
  assert.deepEqual(point.map((s) => s[0]), [t.missing, CATEGORY_COLORS[0], CATEGORY_COLORS[1]]);
  assert.deepEqual(point.map((s) => s[1]), [1, 4, 3]);
});

test('a point that fails a filter is drawn faintly when ghosts are on and not at all when they are off', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const { mask, count } = applyFilters(a, { numbers: { score: { min: 3 } } });
  assert.equal(count, 5);
  for (const [ghost, drawn, ghosts] of [[true, 5, 3], [false, 5, 0]]) {
    const ctx = fakeCtx();
    const r = drawBase(ctx, { w: W, h: H, atlas: a, view, mask, spec: colorSpec(a, 'score'), ghost });
    assert.deepEqual(r, { drawn, ghosts }, `ghost ${ghost}`);
    assert.equal(ctx.calls.filter((c) => c[0] === 'fillRect').length, drawn + ghosts);
    assert.equal(ctx.calls.some((c) => c[0] === 'set fillStyle' && c[1] === THEMES.dark.ghost), ghost);
  }
});

test('only the points in the window are drawn when the view is zoomed in', () => {
  const a = atlas();
  const ctx = fakeCtx();
  // a window of about 1.2 x 0.9 map units around (0, 0): the points a (0,0) and, depending on the edge, nothing else
  const view = { cx: 0, cy: 0, scale: 100 };
  const r = drawBase(ctx, { w: W, h: H, atlas: a, view, spec: colorSpec(a, null), size: 2 });
  const pr = plotRect(W, H);
  let want = 0;
  for (let i = 0; i < a.n; i++) { const [sx, sy] = toScreen(view, W, H, a.x[i], a.y[i]); if (sx >= pr.x0 - 2 && sx <= pr.x1 + 2 && sy >= pr.y0 - 2 && sy <= pr.y1 + 2) want++; }
  assert.equal(r.drawn, want);
  assert.ok(want >= 1 && want < 8);
});

test('the axes: labels, grid lines inside the plot area, the frame, and the axis names', () => {
  const a = buildAtlas(validateAtlas({ axes: ['first', 'second'], ids: ['a', 'b'], x: [0, 10], y: [0, 5] }).doc);
  const view = fitView(a.extent, W, H, 40);
  const ctx = fakeCtx();
  drawBase(ctx, { w: W, h: H, atlas: a, view, spec: colorSpec(a, null) });
  const texts = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  assert.ok(texts.includes('first') && texts.includes('second'));
  assert.ok(['0', '2', '4', '6', '8', '10'].every((t) => texts.includes(t)), texts.join(' '));
  assert.ok(ctx.calls.some((c) => c[0] === 'strokeRect'));
  const pr = plotRect(W, H);
  for (const c of ctx.calls.filter((x) => x[0] === 'moveTo' || x[0] === 'lineTo')) {
    assert.ok(c[1] >= pr.x0 - 1e-9 && c[1] <= pr.x1 + 1e-9 && c[2] >= pr.y0 - 1e-9 && c[2] <= pr.y1 + 1e-9, `${c}`);
  }
});

test('drawBase and drawOverlay clear the canvas first, in both themes', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  for (const theme of ['dark', 'light']) {
    const c1 = fakeCtx(), c2 = fakeCtx();
    drawBase(c1, { w: W, h: H, atlas: a, view, spec: colorSpec(a, null), theme });
    drawOverlay(c2, { w: W, h: H, atlas: a, view, theme });
    assert.deepEqual(c1.calls[0], ['clearRect', 0, 0, W, H]);
    assert.deepEqual(c2.calls[0], ['clearRect', 0, 0, W, H]);
  }
});

test('the overlay counts what it draws: the selected points in the window and passing the filters, and each marked set', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const mask = Uint8Array.from([1, 1, 0, 1, 1, 1, 1, 1]);
  const ctx = fakeCtx();
  const marks = a.marks.map((m, k) => ({ indices: m.indices, shape: markShape(k), color: THEMES.dark.marks[k] }));
  const r = drawOverlay(ctx, { w: W, h: H, atlas: a, view, mask, selected: Int32Array.of(0, 2, 7), marks });
  assert.deepEqual(r, { selected: 2, marked: [1, 1], compared: 0 }, 'c (2) fails the filter, so it is neither selected-drawn nor marked-drawn');
  assert.equal(ctx.calls.filter((c) => c[0] === 'fillRect').length, 2);
  assert.ok(nums(ctx.calls).every(Number.isFinite));
  assert.equal(ctx.calls.filter((c) => c[0] === 'save').length, ctx.calls.filter((c) => c[0] === 'restore').length);
});

test('each marked set has its own shape: a ring, a diamond, a triangle, a square, and then again', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 7, 8].map(markShape), ['ring', 'diamond', 'triangle', 'square', 'ring', 'square', 'ring']);
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const draw = (shape) => { const ctx = fakeCtx(); drawOverlay(ctx, { w: W, h: H, atlas: a, view, marks: [{ indices: Int32Array.of(0), shape, color: '#ffffff' }] }); return ctx.calls.map((c) => c[0]); };
  assert.ok(draw('ring').includes('arc'));
  assert.equal(draw('diamond').filter((n) => n === 'lineTo').length, 3);
  assert.equal(draw('triangle').filter((n) => n === 'lineTo').length, 2);
  assert.ok(draw('square').includes('rect'));
});

test('a query is drawn as a star with a line to each of its nearest points, and the point under the pointer is ringed', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const ctx = fakeCtx();
  drawOverlay(ctx, { w: W, h: H, atlas: a, view, query: { x: 0.5, y: 0.5 }, neighbours: [0, 1, 4], hover: 5 });
  const names = ctx.calls.map((c) => c[0]);
  assert.equal(names.filter((n) => n === 'setLineDash').length, 2, 'dashed while the lines are drawn, solid after');
  assert.equal(ctx.calls.filter((c) => c[0] === 'arc').length, 1, 'the ring of the hovered point');
  assert.ok(names.filter((n) => n === 'stroke').length >= 4);
  const hidden = fakeCtx();
  drawOverlay(hidden, { w: W, h: H, atlas: a, view, mask: Uint8Array.from([1, 1, 1, 1, 1, 0, 1, 1]), hover: 5 });
  assert.equal(hidden.calls.filter((c) => c[0] === 'arc').length, 0, 'a point that fails the filter gets no ring');
  const off = fakeCtx();
  drawOverlay(off, { w: W, h: H, atlas: a, view, hover: 99 });
  assert.equal(off.calls.filter((c) => c[0] === 'arc').length, 0, 'a hover index beyond the map is ignored');
});

test('a lasso being drawn is a closed dashed outline over a faint fill; fewer than two corners draw nothing', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const ctx = fakeCtx();
  drawOverlay(ctx, { w: W, h: H, atlas: a, view, lasso: [60, 60, 200, 60, 200, 150, 60, 150] });
  const names = ctx.calls.map((c) => c[0]);
  assert.ok(names.includes('closePath') && names.includes('fill'));
  assert.deepEqual(ctx.calls.filter((c) => c[0] === 'lineTo').map((c) => [c[1], c[2]]), [[200, 60], [200, 150], [60, 150]]);
  const none = fakeCtx();
  drawOverlay(none, { w: W, h: H, atlas: a, view, lasso: [60, 60] });
  assert.ok(!none.calls.some((c) => c[0] === 'closePath'));
});

test('a drawing with no points in the window and with MISSING for every slot still draws without error', () => {
  const a = buildAtlas(validateAtlas({ ids: ['a', 'b'], x: [0, 1], y: [0, 1], columns: { v: { type: 'number', values: [null, null] } } }).doc);
  const ctx = fakeCtx();
  const view = fitView(a.extent, W, H, 40);
  const r = drawBase(ctx, { w: W, h: H, atlas: a, view, spec: colorSpec(a, 'v') });
  assert.equal(r.drawn, 2);
  assert.ok(ctx.calls.some((c) => c[0] === 'set fillStyle' && c[1] === THEMES.dark.missing));
  const far = drawBase(fakeCtx(), { w: W, h: H, atlas: a, view: { cx: 1e6, cy: 1e6, scale: 10 }, spec: colorSpec(a, 'v') });
  assert.deepEqual(far, { drawn: 0, ghosts: 0 });
  assert.equal(MISSING, 255);
});

test('a comparison draws a line and a dot for each nearest point in the original space, a ring for each nearest on the map, and the point itself', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  const ctx = fakeCtx();
  const r = drawOverlay(ctx, { w: W, h: H, atlas: a, view, size: 3, compare: { from: 4, original: [0, 1, 2], map: [1, 3] } });
  assert.equal(r.compared, 3);
  const lines = ctx.calls.filter((c) => c[0] === 'lineTo');
  const [fx, fy] = toScreen(view, W, H, a.x[4], a.y[4]);
  assert.equal(lines.length, 3, 'one line to each nearest point in the original space');
  const moves = ctx.calls.filter((c) => c[0] === 'moveTo');
  assert.ok(moves.every((m) => Math.abs(m[1] - fx) < 1e-9 && Math.abs(m[2] - fy) < 1e-9), 'every line starts at the point compared');
  lines.forEach((l, p) => {
    const [sx, sy] = toScreen(view, W, H, a.x[[0, 1, 2][p]], a.y[[0, 1, 2][p]]);
    assert.ok(Math.abs(l[1] - sx) < 1e-9 && Math.abs(l[2] - sy) < 1e-9, `line ${p} ends at its nearest point`);
  });
  const arcs = ctx.calls.filter((c) => c[0] === 'arc');
  assert.equal(arcs.length, 3 + 2 + 1, 'three dots, two rings, the point itself');
  assert.deepEqual(arcs.slice(3, 5).map((c) => c[3]), [8, 8], 'a ring is the size of the point plus 5');
  assert.deepEqual(arcs.slice(0, 3).map((c) => c[3]), [4.5, 4.5, 4.5], 'a dot is the size of the point plus 1.5');
  assert.equal(arcs[5][3], 6);
  assert.equal(ctx.calls.filter((c) => c[0] === 'save').length, ctx.calls.filter((c) => c[0] === 'restore').length);
  assert.ok(nums(ctx.calls).every(Number.isFinite));
});

test('a comparison with an index that is not on the map, or none, draws nothing of it, and an index inside a list that is not on the map is skipped', () => {
  const a = atlas();
  const view = fitView(a.extent, W, H, 40);
  for (const compare of [null, { from: -1, original: [0], map: [0] }, { from: 8, original: [0], map: [0] }, { from: 99, original: [0], map: [0] }]) {
    const ctx = fakeCtx();
    const r = drawOverlay(ctx, { w: W, h: H, atlas: a, view, compare });
    assert.equal(r.compared, 0);
    assert.equal(ctx.calls.filter((c) => c[0] === 'arc').length, 0);
  }
  const ctx = fakeCtx();
  const r = drawOverlay(ctx, { w: W, h: H, atlas: a, view, compare: { from: 0, original: [1, 99, -3], map: [2, 77] } });
  assert.equal(r.compared, 1);
  assert.equal(ctx.calls.filter((c) => c[0] === 'arc').length, 1 + 1 + 1);
});

test('a comparison is drawn in both themes with a colour of its own', () => {
  assert.notEqual(THEMES.dark.compare, THEMES.light.compare);
  for (const theme of ['dark', 'light']) {
    const a = atlas();
    const ctx = fakeCtx();
    drawOverlay(ctx, { w: W, h: H, atlas: a, view: fitView(a.extent, W, H, 40), theme, compare: { from: 0, original: [1], map: [1] } });
    assert.ok(ctx.calls.some((c) => c[0] === 'set strokeStyle' && c[1] === THEMES[theme].compare), theme);
  }
});
