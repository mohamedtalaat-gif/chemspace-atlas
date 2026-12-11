import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VERSION, LIMITS, BINS, SLOTS, MISSING, NEIGHBOURS, validateAtlas, buildAtlas, quantile, numberStats, categoryStats, columnStats, checkFilters, applyFilters, colorSpec,
  buildGrid, nearestK, pointInPolygon, selectPolygon, mergeSelection, hop, summarizeSelection, allStats, fitView, toScreen, toMap, zoomAt, panView, formatNumber, describeMap,
} from '../src/core.js';

// Eight points on a small grid, worked out by hand in the tests below.
//   g(0,2)
//   d(0,1)  e(1,1)  f(2,1)
//   a(0,0)  b(1,0)  c(2,0)                                    h(3,3)
const DOC = {
  title: 'Eight points',
  axes: ['first', 'second'],
  ids: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
  x: [0, 1, 2, 0, 1, 2, 0, 3],
  y: [0, 0, 0, 1, 1, 1, 2, 3],
  columns: {
    score: { type: 'number', label: 'Score', unit: 'u', values: [1, 2, 3, null, 5, 6, 7, 8] },
    klass: { type: 'category', categories: ['hi', 'lo'], values: ['hi', 'lo', 'hi', null, 'lo', 'hi', 'lo', 'hi'] },
    series: { type: 'category', values: ['q', 'p', 'q', 'p', 'q', 'p', 'q', 'p'] },
  },
  marks: { seen: { label: 'Seen', ids: ['c', 'a'] }, plan: { ids: ['h'] } },
};
const atlas = () => buildAtlas(validateAtlas(structuredClone(DOC)).doc);
const list = (a) => Array.from(a);

test('the version in the code is the version in package.json', () => {
  assert.equal(VERSION, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});

test('a valid document is accepted, copied, and its optional parts are filled in', () => {
  const v = validateAtlas(structuredClone(DOC));
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
  assert.equal(v.doc.title, 'Eight points');
  assert.deepEqual(v.doc.axes, ['first', 'second']);
  assert.deepEqual(Object.keys(v.doc.columns), ['score', 'klass', 'series']);
  assert.deepEqual(v.doc.columns.klass.categories, ['hi', 'lo'], 'a stated order is kept');
  assert.deepEqual(v.doc.columns.series.categories, ['p', 'q'], 'without a stated order the categories are sorted by name');
  assert.equal(v.doc.columns.series.label, null);
  assert.equal(Object.getPrototypeOf(v.doc.columns), null, 'column names cannot collide with object members');
  const min = validateAtlas({ ids: ['only'], x: [1], y: [2] });
  assert.equal(min.ok, true);
  assert.equal(min.doc.title, null);
  assert.deepEqual(min.doc.axes, ['x', 'y']);
});

test('the copy is independent of the input', () => {
  const raw = structuredClone(DOC);
  const v = validateAtlas(raw);
  raw.ids[0] = 'changed';
  raw.x[0] = 99;
  raw.columns.score.values[0] = 99;
  raw.marks.seen.ids[0] = 'changed';
  assert.equal(v.doc.ids[0], 'a');
  assert.equal(v.doc.x[0], 0);
  assert.equal(v.doc.columns.score.values[0], 1);
  assert.equal(v.doc.marks.seen.ids[0], 'c');
});

test('warnings: a column with no values, one value everywhere, one category in use, and a mark on nothing', () => {
  const doc = { ids: ['a', 'b'], x: [0, 1], y: [0, 1], columns: { n0: { type: 'number', values: [null, null] }, n1: { type: 'number', values: [4, 4] }, c1: { type: 'category', values: ['z', 'z'] }, c0: { type: 'category', values: [null, null], categories: ['z'] } }, marks: { none: { ids: [] } } };
  const v = validateAtlas(doc);
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.equal(v.warnings.length, 5);
  assert.match(v.warnings.join(';'), /"n0" has no values at all/);
  assert.match(v.warnings.join(';'), /"n1" has the same value/);
  assert.match(v.warnings.join(';'), /"c1" has only one category in use/);
  assert.match(v.warnings.join(';'), /"c0" has no values at all/);
  assert.match(v.warnings.join(';'), /"none" marks no point/);
});

test('buildAtlas compiles typed arrays: NaN for no value in a number column, -1 in a category column, marks as sorted indices', () => {
  const a = atlas();
  assert.equal(a.n, 8);
  assert.ok(a.x instanceof Float64Array && a.y instanceof Float64Array);
  assert.deepEqual(a.extent, { x: [0, 3], y: [0, 3] });
  const score = a.col('score');
  assert.equal(score.label, 'Score');
  assert.equal(score.unit, 'u');
  assert.ok(Number.isNaN(score.values[3]));
  assert.equal(score.values[7], 8);
  const klass = a.col('klass');
  assert.deepEqual(list(klass.codes), [0, 1, 0, -1, 1, 0, 1, 0]);
  assert.equal(a.col('series').label, 'series', 'a column without a label is called by its name');
  assert.deepEqual(a.marks.map((m) => [m.name, m.label, list(m.indices)]), [['seen', 'Seen', [0, 2]], ['plan', 'plan', [7]]]);
  assert.equal(a.index('e'), 4);
  assert.equal(a.index('nope'), -1);
  assert.equal(a.col('nope'), null);
  assert.equal(a.col('toString'), null, 'a column lookup does not reach into object members');
});

test('quantiles by linear interpolation, worked by hand', () => {
  const s = [1, 2, 3, 5, 6, 7, 8];
  assert.equal(quantile(s, 0), 1);
  assert.equal(quantile(s, 0.25), 2.5); // position 1.5: 2 + 0.5 * (3 - 2)
  assert.equal(quantile(s, 0.5), 5);
  assert.equal(quantile(s, 0.75), 6.5); // position 4.5: 6 + 0.5 * (7 - 6)
  assert.equal(quantile(s, 1), 8);
  assert.equal(quantile([4], 0.3), 4);
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([1, 3], 0.5), 2);
});

test('numeric statistics over all points and over a selection, worked by hand', () => {
  const a = atlas();
  const all = numberStats(a.col('score'));
  assert.equal(all.n, 7);
  assert.equal(all.missing, 1);
  assert.equal(all.mean, 32 / 7);
  assert.deepEqual([all.min, all.q1, all.median, all.q3, all.max], [1, 2.5, 5, 6.5, 8]);
  const sel = numberStats(a.col('score'), Int32Array.of(0, 1, 2));
  assert.deepEqual([sel.n, sel.missing, sel.mean, sel.min, sel.q1, sel.median, sel.q3, sel.max], [3, 0, 2, 1, 1.5, 2, 2.5, 3]);
  const withGap = numberStats(a.col('score'), Int32Array.of(3, 7));
  assert.deepEqual([withGap.n, withGap.missing, withGap.mean, withGap.median], [1, 1, 8, 8]);
  const none = numberStats(a.col('score'), Int32Array.of(3));
  assert.deepEqual(none, { n: 0, missing: 1, mean: null, min: null, q1: null, median: null, q3: null, max: null });
  assert.deepEqual(numberStats(a.col('score'), []).n, 0);
});

test('category statistics: counts, shares of the points that have a value, and the missing', () => {
  const a = atlas();
  const all = categoryStats(a.col('klass'));
  assert.equal(all.n, 7);
  assert.equal(all.missing, 1);
  assert.deepEqual(all.counts.map((c) => [c.category, c.n]), [['hi', 4], ['lo', 3]]);
  assert.equal(all.counts[0].share, 4 / 7);
  const sel = categoryStats(a.col('klass'), Int32Array.of(0, 1, 3));
  assert.deepEqual([sel.n, sel.missing], [2, 1]);
  assert.deepEqual(sel.counts.map((c) => c.share), [0.5, 0.5]);
  const none = categoryStats(a.col('klass'), Int32Array.of(3));
  assert.deepEqual(none.counts.map((c) => c.share), [null, null]);
  assert.deepEqual(columnStats(a.col('klass')), all);
  assert.deepEqual(columnStats(a.col('score')), numberStats(a.col('score')));
});

test('a numeric filter keeps the ends, drops points without a value unless asked, and combines with a category filter', () => {
  const a = atlas();
  const f = (spec) => { const r = applyFilters(a, spec); return [list(r.mask), r.count]; };
  assert.deepEqual(f({ numbers: { score: { min: 2, max: 6 } } }), [[0, 1, 1, 0, 1, 1, 0, 0], 4]);
  assert.deepEqual(f({ numbers: { score: { min: 2, max: 6, missing: true } } }), [[0, 1, 1, 1, 1, 1, 0, 0], 5]);
  assert.deepEqual(f({ numbers: { score: { min: 6 } } })[1], 3, 'only a lower end');
  assert.deepEqual(f({ numbers: { score: { max: 2 } } })[1], 2, 'only an upper end');
  assert.deepEqual(f({ categories: { klass: { values: ['hi'] } } }), [[1, 0, 1, 0, 0, 1, 0, 1], 4]);
  assert.deepEqual(f({ categories: { klass: { values: ['hi'], missing: true } } })[1], 5);
  assert.deepEqual(f({ categories: { klass: { values: [] } } })[1], 0);
  assert.deepEqual(f({ numbers: { score: { min: 2, max: 6 } }, categories: { klass: { values: ['hi'] } } }), [[0, 0, 1, 0, 0, 1, 0, 0], 2]);
  assert.deepEqual(f({}), [[1, 1, 1, 1, 1, 1, 1, 1], 8]);
});

test('a filter that is not well formed is refused, and says why', () => {
  const a = atlas();
  const bad = [
    [{ numbers: { nope: {} } }, /"nope" is not a number column/],
    [{ numbers: { klass: {} } }, /"klass" is not a number column/],
    [{ categories: { score: { values: [] } } }, /"score" is not a category column/],
    [{ numbers: { score: { min: 3, max: 2 } } }, /min above max/],
    [{ numbers: { score: { min: '1' } } }, /min in the filter on "score" must be a finite number/],
    [{ numbers: { score: { max: NaN } } }, /max in the filter/],
    [{ numbers: { score: { min: 1, colour: 1 } } }, /unknown field "colour"/],
    [{ numbers: { score: { missing: 'yes' } } }, /missing in the filter on "score" must be true or false/],
    [{ numbers: { score: 5 } }, /must be an object/],
    [{ categories: { klass: { values: ['zz'] } } }, /has no category "zz"/],
    [{ categories: { klass: { values: 'hi' } } }, /values in the filter on "klass" must be a list/],
    [{ categories: { klass: {} } }, /must be a list/],
    [{ categories: { klass: { values: ['hi'], extra: 1 } } }, /unknown field "extra"/],
    [{ ranges: {} }, /unknown filter field "ranges"/],
    [null, /must be an object/],
    [[], /must be an object/],
    [{ numbers: 5 }, /"numbers" in a filter must be an object/],
    [{ categories: 'klass' }, /"categories" in a filter must be an object/],
  ];
  for (const [spec, re] of bad) assert.throws(() => applyFilters(a, spec), (e) => e instanceof RangeError && re.test(e.message), JSON.stringify(spec));
  const norm = checkFilters(a, { numbers: { score: { min: 2 } }, categories: { klass: { values: ['hi', 'hi'] } } });
  assert.deepEqual(norm.numbers.score, { min: 2, max: null, missing: false });
  assert.deepEqual(norm.categories.klass, { values: ['hi'], missing: false });
});

test('colour by a number: 64 equal steps from the smallest to the largest value, the largest in the last step, no value to MISSING', () => {
  const a = atlas();
  const s = colorSpec(a, 'score');
  assert.equal(s.kind, 'number');
  assert.deepEqual(s.domain, [1, 8]);
  assert.deepEqual(s.clipped, { low: 0, high: 0 });
  // floor((v - 1) / 7 * 64)
  assert.deepEqual(list(s.slot), [0, 9, 18, MISSING, 36, 45, 54, BINS - 1]);
  assert.equal(BINS, 64);
});

test('robust colouring cuts at the 2nd and 98th percentile and counts what falls outside', () => {
  const values = Array.from({ length: 101 }, (_, i) => i);
  const a = buildAtlas(validateAtlas({ ids: values.map((i) => `p${i}`), x: values, y: values, columns: { v: { type: 'number', values } } }).doc);
  const plain = colorSpec(a, 'v');
  assert.deepEqual(plain.domain, [0, 100]);
  const r = colorSpec(a, 'v', { robust: true });
  assert.deepEqual(r.domain, [2, 98]);
  assert.deepEqual(r.clipped, { low: 2, high: 2 });
  assert.equal(r.slot[0], 0);
  assert.equal(r.slot[2], 0);
  assert.equal(r.slot[98], BINS - 1);
  assert.equal(r.slot[100], BINS - 1);
  assert.equal(r.slot[50], Math.floor((48 / 96) * 64));
});

test('colour by a constant column, an empty column, and nothing', () => {
  const a = buildAtlas(validateAtlas({ ids: ['a', 'b', 'c'], x: [0, 1, 2], y: [0, 0, 0], columns: { same: { type: 'number', values: [4, 4, null] }, empty: { type: 'number', values: [null, null, null] } } }).doc);
  assert.deepEqual(list(colorSpec(a, 'same').slot), [0, 0, MISSING]);
  const e = colorSpec(a, 'empty');
  assert.equal(e.domain, null);
  assert.deepEqual(list(e.slot), [MISSING, MISSING, MISSING]);
  assert.deepEqual(colorSpec(a, null), { kind: 'none', name: null });
  assert.deepEqual(colorSpec(a, undefined), { kind: 'none', name: null });
  assert.throws(() => colorSpec(a, 'zzz'), RangeError);
});

test('colour by a category: eight colours of their own, the rest share one, no value is MISSING', () => {
  const a = atlas();
  const k = colorSpec(a, 'klass');
  assert.equal(k.kind, 'category');
  assert.deepEqual(list(k.slot), [0, 1, 0, MISSING, 1, 0, 1, 0]);
  assert.equal(k.other, 0);
  const cats = Array.from({ length: 11 }, (_, i) => `c${String(i).padStart(2, '0')}`);
  const big = buildAtlas(validateAtlas({ ids: cats.map((c) => `p${c}`), x: cats.map((_, i) => i), y: cats.map(() => 0), columns: { v: { type: 'category', values: cats } } }).doc);
  const s = colorSpec(big, 'v');
  assert.equal(SLOTS, 8);
  assert.deepEqual(list(s.slot), [0, 1, 2, 3, 4, 5, 6, 7, 8, 8, 8]);
  assert.equal(s.other, 3);
});

test('the nearest points, worked by hand: nearest first, a tie goes to the earlier point, a mask and a distance limit apply', () => {
  const a = atlas(), g = buildGrid(a);
  const ids = (r) => r.map((x) => a.ids[x.index]);
  // from (0.1, 0.1): a 0.1414, then b and d equally far (0.9055), then e 1.2689
  const r = nearestK(a, g, 0.1, 0.1, 3);
  assert.deepEqual(ids(r), ['a', 'b', 'd']);
  assert.ok(Math.abs(r[0].distance - Math.sqrt(0.02)) < 1e-12);
  assert.equal(r[1].distance, r[2].distance);
  const mask = Uint8Array.from([0, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(ids(nearestK(a, g, 0.1, 0.1, 3, mask)), ['b', 'd', 'e']);
  assert.deepEqual(ids(nearestK(a, g, 0.1, 0.1, 3, null, 0.5)), ['a']);
  assert.deepEqual(ids(nearestK(a, g, 0, 0, 5, null, 1)), ['a', 'b', 'd'], 'a point exactly at the distance limit is kept');
  assert.deepEqual(ids(nearestK(a, g, 0.1, 0.1, 100)).length, 8, 'asking for more than there are returns all');
  assert.deepEqual(nearestK(a, g, 0.1, 0.1, 3, new Uint8Array(8)), [], 'nothing passes the mask');
  assert.deepEqual(ids(nearestK(a, g, 100, 100, 1)), ['h'], 'a query far outside the map');
  assert.equal(NEIGHBOURS, 10);
});

test('a bad query is refused', () => {
  const a = atlas(), g = buildGrid(a);
  for (const [x, y, k] of [[NaN, 0, 1], [0, Infinity, 1], ['1', 0, 1], [0, 0, 0], [0, 0, 1.5], [0, 0, -1]]) assert.throws(() => nearestK(a, g, x, y, k), RangeError, `${x} ${y} ${k}`);
});

test('the grid copes with a map that is one point, one line, or one position', () => {
  for (const pts of [[[5, 5]], [[0, 0], [1, 0], [2, 0], [3, 0]], [[2, 2], [2, 2], [2, 2]]]) {
    const a = buildAtlas(validateAtlas({ ids: pts.map((_, i) => `p${i}`), x: pts.map((p) => p[0]), y: pts.map((p) => p[1]) }).doc);
    const g = buildGrid(a);
    const r = nearestK(a, g, 2, 0.4, pts.length);
    assert.equal(r.length, pts.length);
    for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].distance <= r[i].distance);
  }
});

test('a point in a polygon, and the points inside a lasso, worked by hand', () => {
  // the triangle (-0.5,-0.5), (3,-0.5), (-0.5,3); its long side is x + y = 2.5
  const tri = [-0.5, -0.5, 3, -0.5, -0.5, 3];
  assert.equal(pointInPolygon(1, 1, tri), true);
  assert.equal(pointInPolygon(2, 1, tri), false);
  const a = atlas();
  assert.deepEqual(list(selectPolygon(a, tri)), [0, 1, 2, 3, 4, 6]);
  const mask = Uint8Array.from([1, 1, 1, 1, 0, 1, 1, 1]);
  assert.deepEqual(list(selectPolygon(a, tri, mask)), [0, 1, 2, 3, 6]);
  // a concave polygon: an L that leaves out the corner where e sits
  const ell = [-0.5, -0.5, 2.5, -0.5, 2.5, 0.5, 0.5, 0.5, 0.5, 2.5, -0.5, 2.5];
  assert.deepEqual(list(selectPolygon(a, ell)), [0, 1, 2, 3, 6], 'e (1,1) lies in the notch');
  // a triangle whose apex (3, 1) is level with the points d, e and f: a point level with a vertex is counted once, not twice
  assert.deepEqual(list(selectPolygon(a, [0.5, -1, 3, 1, 0.5, 3])), [1, 4, 5], 'b, e and f are inside; c lies right of the lower edge');
  assert.deepEqual(list(selectPolygon(a, [10, 10, 11, 10, 10, 11])), []);
  for (const bad of [[0, 0, 1, 1], [0, 0, 1, 1, 2], [0, 0, 1, 1, 2, NaN], 'x', null, [0, 0, 1, 1, 2, '2']]) assert.throws(() => selectPolygon(a, bad), RangeError, JSON.stringify(bad));
});

test('combining selections: replace, add, remove and toggle, always ascending and without repeats', () => {
  const cur = Int32Array.of(1, 2, 3), inc = Int32Array.of(3, 4);
  assert.deepEqual(list(mergeSelection(cur, inc, 'replace')), [3, 4]);
  assert.deepEqual(list(mergeSelection(cur, inc, 'add')), [1, 2, 3, 4]);
  assert.deepEqual(list(mergeSelection(cur, inc, 'remove')), [1, 2]);
  assert.deepEqual(list(mergeSelection(cur, inc, 'toggle')), [1, 2, 4]);
  assert.deepEqual(list(mergeSelection(Int32Array.of(), Int32Array.of(5, 5, 1), 'add')), [1, 5]);
  assert.deepEqual(list(mergeSelection(cur, Int32Array.of(), 'replace')), []);
  assert.throws(() => mergeSelection(cur, inc, 'xor'), RangeError);
});

test('the keyboard hop goes to the nearest point within 60 degrees of the direction, and stays put when there is none', () => {
  const a = atlas(), g = buildGrid(a);
  assert.equal(hop(a, g, 0, 1, 0), 1, 'right of a is b');
  assert.equal(hop(a, g, 0, 0, 1), 3, 'above a is d');
  assert.equal(hop(a, g, 0, -1, 0), -1, 'nothing to the left of a');
  assert.equal(hop(a, g, 0, 0, -1), -1, 'nothing below a');
  assert.equal(hop(a, g, 0, 1, 1), 1, 'diagonally, b and d are equally near; the earlier wins');
  assert.equal(hop(a, g, 4, -1, -1), 1, 'from e towards the lower left, b and d are equally near and inside 60 degrees; the earlier wins');
  const mask = Uint8Array.from([1, 0, 1, 1, 1, 1, 1, 1]);
  assert.equal(hop(a, g, 0, 1, 0, mask), 4, 'b is filtered out; e (distance 1.41, 45 degrees off) is nearer than c (distance 2)');
  assert.equal(hop(a, g, 0, 1, 0, Uint8Array.from([1, 0, 1, 0, 0, 0, 0, 0])), 2, 'with b, d and e filtered out, c is next to the right');
  assert.throws(() => hop(a, g, 0, 0, 0), RangeError);
  assert.throws(() => hop(a, g, 99, 1, 0), RangeError);
  assert.throws(() => hop(a, g, -1, 1, 0), RangeError);
});

test('the summary of a selection: count, centre on the map, and each column beside the same column for all points', () => {
  const a = atlas();
  const s = summarizeSelection(a, Int32Array.of(0, 1, 2));
  assert.equal(s.n, 3);
  assert.deepEqual(s.centroid, [1, 0]);
  assert.deepEqual(s.columns.map((c) => c.name), ['score', 'klass', 'series']);
  assert.equal(s.columns[0].selection.median, 2);
  assert.equal(s.columns[0].all.median, 5);
  assert.equal(s.columns[0].unit, 'u');
  assert.equal(s.columns[1].selection.counts[0].n, 2);
  assert.equal(allStats(a), allStats(a), 'worked out once for each atlas');
  assert.deepEqual(summarizeSelection(a, []).centroid, null);
});

test('the view: fitting, the mapping to the screen and back, one scale for both axes', () => {
  const v = fitView({ x: [0, 10], y: [0, 5] }, 120, 80, 10);
  assert.deepEqual(v, { cx: 5, cy: 2.5, scale: 10 }); // min(100 / 10, 60 / 5)
  assert.deepEqual(toScreen(v, 120, 80, 5, 2.5), [60, 40]);
  assert.deepEqual(toScreen(v, 120, 80, 0, 0), [10, 65]);
  assert.deepEqual(toScreen(v, 120, 80, 10, 5), [110, 15]);
  assert.deepEqual(toMap(v, 120, 80, 10, 65), [0, 0]);
  for (const [x, y] of [[1.25, 3.5], [-4, 9], [0, 0]]) {
    const [sx, sy] = toScreen(v, 120, 80, x, y);
    const [mx, my] = toMap(v, 120, 80, sx, sy);
    assert.ok(Math.abs(mx - x) < 1e-12 && Math.abs(my - y) < 1e-12);
  }
  assert.equal(fitView({ x: [3, 3], y: [4, 4] }, 100, 100).scale, 1, 'a single position');
  assert.equal(fitView({ x: [0, 1], y: [0, 1] }, 20, 20, 24).scale, 1, 'a box too small for its padding');
  const line = fitView({ x: [0, 10], y: [2, 2] }, 120, 80, 10);
  assert.equal(line.scale, 10, 'a flat map is fitted by its width alone');
});

test('zooming keeps the map position under the pointer, respects the limits, and panning follows the pointer', () => {
  const v = { cx: 5, cy: 2.5, scale: 10 };
  const z = zoomAt(v, 2, 30, 20, 120, 80);
  assert.equal(z.scale, 20);
  const before = toMap(v, 120, 80, 30, 20), after = toMap(z, 120, 80, 30, 20);
  assert.ok(Math.abs(before[0] - after[0]) < 1e-12 && Math.abs(before[1] - after[1]) < 1e-12);
  assert.equal(zoomAt(v, 100, 0, 0, 120, 80, { max: 50 }).scale, 50);
  assert.equal(zoomAt(v, 0.001, 0, 0, 120, 80, { min: 4 }).scale, 4);
  for (const f of [0, -1, NaN, Infinity]) assert.throws(() => zoomAt(v, f, 0, 0, 120, 80), RangeError);
  const p = panView(v, 10, -20);
  assert.deepEqual(p, { cx: 4, cy: 0.5, scale: 10 });
  // the point that was under (60, 40) is now under (70, 20)
  const m0 = toMap(v, 120, 80, 60, 40), m1 = toMap(p, 120, 80, 70, 20);
  assert.ok(Math.abs(m0[0] - m1[0]) < 1e-12 && Math.abs(m0[1] - m1[1]) < 1e-12);
});

test('number formatting and the sentence that describes the map', () => {
  assert.equal(formatNumber(0.123456), '0.123');
  assert.equal(formatNumber(1234.5678), '1230');
  assert.equal(formatNumber(0), '0');
  assert.equal(formatNumber(null), 'n/a');
  assert.equal(formatNumber(NaN), 'n/a');
  const a = atlas();
  assert.equal(describeMap({ atlas: a, colorBy: null, visible: 8, selected: 0, marksShown: [] }), 'Map of 8 points.');
  assert.equal(describeMap({ atlas: a, colorBy: 'score', visible: 5, selected: 2, marksShown: ['Seen'] }), 'Map of 8 points, coloured by Score (u). 5 of them pass the filters. 2 selected. Marked: Seen.');
});

test('the limits are the ones the README states', () => {
  assert.deepEqual({ ...LIMITS }, { points: 200000, columns: 50, categories: 50, marks: 8, cells: 5e6, chars: 200, maxAbs: 1e9, problems: 100, csvChars: 50e6, features: 1000, referenceCells: 5e6, bitWidth: 65536, bits: 1e7 });
  assert.ok(Object.isFrozen(LIMITS));
});
