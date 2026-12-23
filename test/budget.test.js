import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { LIMITS, validateAtlas, buildAtlas, buildGrid, nearestK, applyFilters, colorSpec, selectPolygon, summarizeSelection, provenance, fitView } from '../src/core.js';
import { drawBase, drawOverlay } from '../src/draw.js';
import { CHECK, checkPlan, checkFidelity, comparePoint } from '../src/fidelity.js';

// Budgets. I measured each value on 11 December 2026 and added a margin. When a feature needs more, I raise the number here
// in the same change, so growth is something I decide and not an accident. The timings are medians on an Apple laptop with Node 24.
// source shipped to the page: 145,437 bytes, 43,889 gzipped; demo data 1,790,251 bytes, 516,142 gzipped
// a document at the limits (200,000 points, three columns, two marked sets): check + compile 60 ms, grid 1 ms, a filter 2 ms, three colour
// specs 28 ms, 100 nearest-10 queries 22 ms, a lasso with its summary 4 ms, one redraw of base and overlay 7 ms, the record 410 ms
// an original space at the limits (200,000 points of 25 numbers, or 49 bits each): check + compile 130 ms, 20 points checked 300 ms to 400 ms,
// the default plan 3.4 s, one point compared 10 to 16 ms, the record 2.4 s
const BUDGET = {
  rawBytes: 152000, gzipBytes: 46500, demoRawBytes: 1850000, demoGzipBytes: 545000, loadMs: 400, gridMs: 30, filterMs: 60, colourMs: 250, queryMs: 300, lassoMs: 80, drawMs: 150, recordMs: 4000,
  refLoadMs: 800, check20Ms: 2500, planMs: 12000, compareMs: 250, refRecordMs: 8000,
};

const SRC = new URL('../src/', import.meta.url);
const files = readdirSync(SRC).filter((f) => f.endsWith('.js'));
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const time = (f, runs = 5) => { f(); const a = []; for (let i = 0; i < runs; i++) { const t0 = performance.now(); f(); a.push(performance.now() - t0); } return median(a); };

test('the code shipped to the page stays within its size budget', (t) => {
  let raw = 0, gz = 0;
  for (const f of files) {
    const b = readFileSync(new URL(f, SRC));
    raw += b.length;
    gz += gzipSync(b, { level: 9 }).length;
  }
  t.diagnostic(`source ${raw} bytes, ${gz} gzipped, in ${files.length} files`);
  assert.ok(raw <= BUDGET.rawBytes, `${raw} bytes raw is over the budget of ${BUDGET.rawBytes}`);
  assert.ok(gz <= BUDGET.gzipBytes, `${gz} bytes gzipped is over the budget of ${BUDGET.gzipBytes}`);
});

test('the demo data stay within their size budget', (t) => {
  const b = readFileSync(new URL('../demo/atlas.json', import.meta.url));
  const gz = gzipSync(b, { level: 9 }).length;
  t.diagnostic(`demo data ${b.length} bytes, ${gz} gzipped`);
  assert.ok(b.length <= BUDGET.demoRawBytes, `${b.length} bytes is over ${BUDGET.demoRawBytes}`);
  assert.ok(gz <= BUDGET.demoGzipBytes, `${gz} gzipped is over ${BUDGET.demoGzipBytes}`);
});

test('nothing is loaded from another origin and nothing is stored: no remote import, fetch or script, no web storage, no cookie', () => {
  const texts = [...files.map((f) => readFileSync(new URL(f, SRC), 'utf8')), readFileSync(new URL('../demo/index.html', import.meta.url), 'utf8')];
  for (const s of texts) {
    assert.doesNotMatch(s, /(?:import|from)\s*\(?\s*['"`]https?:/);
    assert.doesNotMatch(s, /fetch\(\s*['"`]https?:/);
    assert.doesNotMatch(s, /<(?:script|link)[^>]+(?:src|href)=["']https?:/);
    assert.doesNotMatch(s, /@import\s+url\(\s*['"]?https?:/);
    assert.doesNotMatch(s, /XMLHttpRequest|sendBeacon|WebSocket|new EventSource|navigator\.(?:geolocation|clipboard)|document\.cookie|localStorage|sessionStorage|indexedDB|eval\(|new Function/);
  }
});

test('the component file is valid JavaScript and imports only its own files', () => {
  const r = spawnSync(process.execPath, ['--check', new URL('../src/chemspace-atlas.js', import.meta.url).pathname], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(new URL('chemspace-atlas.js', SRC), 'utf8');
  const imports = [...text.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['./core.js', './draw.js', './fidelity.js']);
  for (const spec of imports) assert.ok(files.includes(spec.slice(2)), `${spec} is not a file of src`);
});

/** A document at the stated limits: the most points the validator accepts, with a number, a category and a gappy column and two marked sets. */
function bigDoc(n) {
  let seed = 7;
  const r = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const ids = Array.from({ length: n }, (_, i) => `P${i}`);
  const cx = Array.from({ length: 30 }, () => (r() - 0.5) * 40), cy = Array.from({ length: 30 }, () => (r() - 0.5) * 40);
  const cl = ids.map(() => Math.floor(r() * 30));
  return {
    title: 'budget', ids,
    x: ids.map((_, i) => cx[cl[i]] + (r() + r() + r() - 1.5) * 3), y: ids.map((_, i) => cy[cl[i]] + (r() + r() + r() - 1.5) * 3),
    columns: {
      score: { type: 'number', values: ids.map(() => (r() < 0.05 ? null : (r() - 0.5) * 8)) },
      series: { type: 'category', values: ids.map((_, i) => `S${cl[i]}`) },
      size: { type: 'number', values: ids.map(() => Math.exp(3 + r())) },
    },
    marks: { a: { ids: ids.filter(() => r() < 0.001) }, b: { ids: ids.filter(() => r() < 0.0002) } },
  };
}
const noop = () => {};
const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : noop), set: (o, k, v) => { o[k] = v; return true; } });

test('a document at the limits is checked, compiled, filtered, coloured, searched, selected, drawn and recorded within the time budget', (t) => {
  const n = LIMITS.points;
  const raw = bigDoc(n);
  const v = validateAtlas(raw);
  assert.equal(v.ok, true, v.errors.slice(0, 3).join('; '));
  const load = () => buildAtlas(validateAtlas(raw).doc);
  const a = load();
  const grid = buildGrid(a);
  const view = fitView(a.extent, 900, 560, 24);
  const spec = colorSpec(a, 'score');
  const { mask } = applyFilters(a, { numbers: { score: { min: -1, max: 2 } }, categories: { series: { values: ['S1', 'S2', 'S3', 'S4', 'S5'], missing: false } } });
  const poly = [-5, -5, 8, -4, 9, 7, -3, 9];
  const m = {
    load: time(load, 3), grid: time(() => buildGrid(a)), filter: time(() => applyFilters(a, { numbers: { score: { min: -1, max: 2 } }, categories: { series: { values: ['S1', 'S2'], missing: false } } })),
    colour: time(() => { colorSpec(a, 'score'); colorSpec(a, 'score', { robust: true }); colorSpec(a, 'series'); }),
    query: time(() => { for (let i = 0; i < 100; i++) nearestK(a, grid, (i % 10) * 2 - 9, ((i * 7) % 10) * 2 - 9, 10, mask); }),
    lasso: time(() => { const sel = selectPolygon(a, poly); summarizeSelection(a, sel); }),
    draw: time(() => { drawBase(ctx, { w: 900, h: 560, atlas: a, view, mask, spec, size: 2.5 }); drawOverlay(ctx, { w: 900, h: 560, atlas: a, view, mask, selected: selectPolygon(a, poly), marks: a.marks.map((k) => ({ indices: k.indices, shape: 'ring', color: '#fff' })) }); }, 3),
  };
  const t1 = performance.now();
  provenance(raw);
  m.record = performance.now() - t1;
  t.diagnostic(`${n} points: check+compile ${m.load.toFixed(0)} ms; grid ${m.grid.toFixed(0)} ms; filter ${m.filter.toFixed(0)} ms; colour (3 specs) ${m.colour.toFixed(0)} ms; 100 nearest-10 queries ${m.query.toFixed(0)} ms; lasso+summary ${m.lasso.toFixed(0)} ms; one redraw ${m.draw.toFixed(0)} ms; record ${m.record.toFixed(0)} ms`);
  assert.ok(m.load <= BUDGET.loadMs, `loading took ${m.load} ms, over ${BUDGET.loadMs}`);
  assert.ok(m.grid <= BUDGET.gridMs, `the grid took ${m.grid} ms, over ${BUDGET.gridMs}`);
  assert.ok(m.filter <= BUDGET.filterMs, `a filter took ${m.filter} ms, over ${BUDGET.filterMs}`);
  assert.ok(m.colour <= BUDGET.colourMs, `colouring took ${m.colour} ms, over ${BUDGET.colourMs}`);
  assert.ok(m.query <= BUDGET.queryMs, `100 queries took ${m.query} ms, over ${BUDGET.queryMs}`);
  assert.ok(m.lasso <= BUDGET.lassoMs, `a lasso took ${m.lasso} ms, over ${BUDGET.lassoMs}`);
  assert.ok(m.draw <= BUDGET.drawMs, `a redraw took ${m.draw} ms, over ${BUDGET.drawMs}`);
  assert.ok(m.record <= BUDGET.recordMs, `the record took ${m.record} ms, over ${BUDGET.recordMs}`);
});

/** The most an original space may hold: 200,000 points with 25 numbers each, or with 49 bits on each (9.8 million of the 10 million allowed). */
function bigReference(kind) {
  let seed = 11;
  const r = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const n = LIMITS.points;
  const ids = Array.from({ length: n }, (_, i) => `P${i}`);
  const x = ids.map(() => (r() - 0.5) * 40), y = ids.map(() => (r() - 0.5) * 40);
  if (kind === 'features') {
    const d = Math.floor(LIMITS.referenceCells / n);
    return { ids, x, y, reference: { metric: 'euclidean', scale: 'standardize', features: ids.map((_, i) => Array.from({ length: d }, (_, j) => (j === 0 ? x[i] : j === 1 ? y[i] : r() * 4))) } };
  }
  const width = 2048;
  return { ids, x, y, reference: { metric: 'tanimoto', width, bits: ids.map(() => { const on = new Set(); while (on.size < 49) on.add(Math.floor(r() * width)); return [...on].sort((p, q) => p - q); }) } };
}

test('an original space at the limits is checked and compiled, a few points are checked and one is compared, within the time budget, and the default plan fits its budget', (t) => {
  for (const kind of ['features', 'bits']) {
    const raw = bigReference(kind);
    const v = validateAtlas(raw);
    assert.equal(v.ok, true, v.errors.slice(0, 3).join('; '));
    const load = time(() => buildAtlas(validateAtlas(raw).doc), 3);
    const a = buildAtlas(v.doc);
    const plan = checkPlan(a);
    const t20 = time(() => checkFidelity(a, { points: 20 }), 3);
    const cmp = time(() => comparePoint(a, 777), 5);
    t.diagnostic(`${kind}: check+compile ${load.toFixed(0)} ms; 20 points checked ${t20.toFixed(0)} ms (${(t20 / 20).toFixed(1)} ms each); the default plan checks ${plan.points} points; one point compared ${cmp.toFixed(0)} ms`);
    assert.ok(load <= BUDGET.refLoadMs, `${kind}: loading took ${load} ms, over ${BUDGET.refLoadMs}`);
    assert.ok(t20 <= BUDGET.check20Ms, `${kind}: 20 points took ${t20} ms, over ${BUDGET.check20Ms}`);
    assert.ok(cmp <= BUDGET.compareMs, `${kind}: a comparison took ${cmp} ms, over ${BUDGET.compareMs}`);
    assert.ok(plan.points >= CHECK.minPoints && plan.points < a.n, `${kind}: the default plan checks a sample (${plan.points})`);
    assert.ok(plan.steps <= CHECK.budget + plan.stepsPerPoint, `${kind}: the plan stays inside its budget`);
    // the plan promises a few seconds; measure the promise, with room for a slower machine
    const t0 = performance.now();
    checkFidelity(a, { points: 8 });
    const perPoint = (performance.now() - t0) / 8;
    assert.ok(perPoint * plan.points <= BUDGET.planMs, `${kind}: the default plan would take ${(perPoint * plan.points).toFixed(0)} ms, over ${BUDGET.planMs}`);
    const t1 = performance.now();
    provenance(raw);
    const rec = performance.now() - t1;
    t.diagnostic(`${kind}: record ${rec.toFixed(0)} ms`);
    assert.ok(rec <= BUDGET.refRecordMs, `${kind}: the record took ${rec} ms, over ${BUDGET.refRecordMs}`);
  }
});
