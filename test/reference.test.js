import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, validateAtlas, buildAtlas, provenance } from '../src/core.js';
import { buildReference } from '../src/reference.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A document of n points whose map is arbitrary and whose original space is the given reference. */
const docWith = (n, reference) => ({ ids: Array.from({ length: n }, (_, i) => `p${i}`), x: Array.from({ length: n }, (_, i) => i), y: Array.from({ length: n }, () => 0), reference });
const compile = (n, reference) => {
  const v = validateAtlas(docWith(n, reference));
  assert.equal(v.ok, true, v.errors.join('; '));
  return buildAtlas(v.doc).reference;
};
const close = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} and ${b} differ by ${Math.abs(a - b)}`);

// Independent definitions, written from the formulas and not from the code under test.
const euclid = (a, b) => Math.sqrt(a.reduce((s, v, j) => s + (v - b[j]) * (v - b[j]), 0));
const manhattan = (a, b) => a.reduce((s, v, j) => s + Math.abs(v - b[j]), 0);
const cosine = (a, b) => {
  const dot = a.reduce((s, v, j) => s + v * b[j], 0);
  const na = Math.sqrt(a.reduce((s, v) => s + v * v, 0)), nb = Math.sqrt(b.reduce((s, v) => s + v * v, 0));
  return Math.max(0, 1 - dot / (na * nb));
};
const tanimoto = (a, b) => {
  const A = new Set(a), B = new Set(b);
  const inter = [...A].filter((v) => B.has(v)).length;
  const union = new Set([...A, ...B]).size;
  return union === 0 ? 0 : 1 - inter / union;
};
const standardize = (rows) => {
  const n = rows.length, d = rows[0].length;
  const out = rows.map((r) => r.slice());
  for (let j = 0; j < d; j++) {
    const mean = rows.reduce((s, r) => s + r[j], 0) / n;
    const sd = Math.sqrt(rows.reduce((s, r) => s + (r[j] - mean) ** 2, 0) / n);
    for (let i = 0; i < n; i++) out[i][j] = sd > 0 ? (rows[i][j] - mean) / sd : 0;
  }
  return out;
};

function randomRows(r, n, d, coarse) {
  return Array.from({ length: n }, () => Array.from({ length: d }, () => (coarse ? Math.floor(r() * 4) : (r() - 0.5) * 20)));
}
function randomBits(r, n, width, density) {
  return Array.from({ length: n }, () => { const row = []; for (let b = 0; b < width; b++) if (r() < density) row.push(b); return row; });
}

test('euclidean, manhattan and cosine distances equal the formulas, for every pair, on random rows and on rows full of ties', () => {
  for (const [metric, f] of [['euclidean', euclid], ['manhattan', manhattan], ['cosine', cosine]]) {
    for (const coarse of [false, true]) {
      const r = rng(11 + (coarse ? 1 : 0));
      let rows = randomRows(r, 25, 1 + Math.floor(r() * 6), coarse);
      if (metric === 'cosine') rows = rows.map((row) => (row.every((v) => v === 0) ? row.map(() => 1) : row));
      const ref = compile(rows.length, { metric, features: rows });
      for (let i = 0; i < rows.length; i++) for (let j = 0; j < rows.length; j++) close(ref.dist(i, j), i === j ? 0 : f(rows[i], rows[j]), metric === 'cosine' ? 1e-12 : 1e-12);
    }
  }
});

test('Tanimoto distance is one minus the share of shared bits, for every pair; two empty fingerprints are the same fingerprint', () => {
  const r = rng(5);
  for (const density of [0.02, 0.2, 0.7]) {
    const bits = randomBits(r, 30, 40, density);
    const ref = compile(bits.length, { metric: 'tanimoto', width: 40, bits });
    for (let i = 0; i < bits.length; i++) for (let j = 0; j < bits.length; j++) assert.equal(ref.dist(i, j), i === j ? 0 : tanimoto(bits[i], bits[j]), `${density} ${i} ${j}`);
  }
  const ref = compile(3, { metric: 'tanimoto', width: 8, bits: [[], [], [1]] });
  assert.equal(ref.dist(0, 1), 0);
  assert.equal(ref.dist(0, 2), 1);
  assert.equal(ref.empty, 2);
});

test('standardizing gives each number mean 0 and standard deviation 1 over all points; a number that never changes counts for nothing', () => {
  const r = rng(2);
  const rows = randomRows(r, 40, 4, false).map((row) => [...row, 7]); // the last number is the same everywhere
  const z = standardize(rows);
  const ref = compile(rows.length, { metric: 'euclidean', scale: 'standardize', features: rows });
  for (let i = 0; i < rows.length; i++) for (let j = 0; j < rows.length; j++) close(ref.dist(i, j), euclid(z[i], z[j]));
  for (let j = 0; j < 4; j++) {
    const col = z.map((row) => row[j]);
    close(col.reduce((s, v) => s + v, 0) / col.length, 0);
    close(Math.sqrt(col.reduce((s, v) => s + v * v, 0) / col.length), 1);
  }
  const unscaled = compile(rows.length, { metric: 'euclidean', features: rows });
  assert.notEqual(unscaled.dist(0, 1), ref.dist(0, 1), 'scaling changes the distances when the numbers have different spreads');
  assert.equal(ref.scale, 'standardize');
  assert.equal(unscaled.scale, 'none');
});

test('a distance is zero from a point to itself, the same both ways round, and dist(i, j) is distancesFrom(i)[j]', () => {
  const r = rng(8);
  const cases = [
    ['euclidean', { features: randomRows(r, 30, 3, false) }], ['manhattan', { features: randomRows(r, 30, 5, true) }],
    ['cosine', { features: randomRows(r, 30, 4, false) }], ['tanimoto', { width: 30, bits: randomBits(r, 30, 30, 0.15) }],
  ];
  for (const [metric, body] of cases) {
    const ref = compile(30, { metric, ...body });
    const out = new Float64Array(30), again = new Float64Array(30);
    for (let i = 0; i < 30; i++) {
      assert.equal(ref.dist(i, i), 0, metric);
      ref.distancesFrom(i, out);
      assert.equal(out[i], 0, metric);
      for (let j = 0; j < 30; j++) { assert.equal(out[j], ref.dist(i, j), `${metric} ${i} ${j}`); assert.equal(ref.dist(i, j), ref.dist(j, i), `${metric} symmetric ${i} ${j}`); }
      ref.distancesFrom(i, again); // a second call must not be spoiled by the first (the bit marks are cleared)
      assert.deepEqual(again, out, metric);
    }
  }
});

test('Euclidean, Manhattan and Tanimoto distances obey the triangle inequality; no distance is negative or above its bound', () => {
  const r = rng(21);
  for (const [metric, body] of [['euclidean', { features: randomRows(r, 25, 3, false) }], ['manhattan', { features: randomRows(r, 25, 3, true) }], ['tanimoto', { width: 20, bits: randomBits(r, 25, 20, 0.25) }]]) {
    const ref = compile(25, { metric, ...body });
    for (let a = 0; a < 25; a++) for (let b = 0; b < 25; b++) for (let c = 0; c < 25; c++) assert.ok(ref.dist(a, c) <= ref.dist(a, b) + ref.dist(b, c) + 1e-9, `${metric} ${a} ${b} ${c}`);
    for (let a = 0; a < 25; a++) for (let b = 0; b < 25; b++) { const d = ref.dist(a, b); assert.ok(d >= 0 && (metric !== 'tanimoto' || d <= 1), metric); }
  }
  const ref = compile(25, { metric: 'cosine', features: randomRows(r, 25, 3, false) });
  for (let a = 0; a < 25; a++) for (let b = 0; b < 25; b++) { const d = ref.dist(a, b); assert.ok(d >= 0 && d <= 2 + 1e-12, 'cosine'); }
});

test('the reference reports what it is made of, and buildReference does not keep a link to the rows it was given', () => {
  const rows = [[0, 0, 1], [1, 2, 3]];
  const e = compile(2, { label: 'three descriptors', metric: 'manhattan', features: rows });
  assert.deepEqual([e.kind, e.metric, e.size, e.label, e.cost > 0], ['dense', 'manhattan', 3, 'three descriptors', true]);
  const v = validateAtlas(docWith(2, { metric: 'manhattan', features: rows }));
  const mine = buildReference(v.doc.reference, 2);
  v.doc.reference.features[0][0] = 100; // changing the checked copy afterwards must not change distances already compiled
  assert.equal(mine.dist(0, 1), 1 + 2 + 2);
  const b = compile(2, { metric: 'tanimoto', width: 64, bits: [[1], [1, 2]] });
  assert.deepEqual([b.kind, b.metric, b.size, b.label], ['bits', 'tanimoto', 64, null]);
});

test('a document keeps its reference as a clean copy that does not share rows with the input, and the cleaned document is accepted again unchanged', () => {
  const input = docWith(3, { metric: 'euclidean', scale: 'standardize', features: [[1, 2], [3, 4], [5, 7]], label: 'L' });
  const v = validateAtlas(input);
  assert.equal(v.ok, true);
  assert.notEqual(v.doc.reference.features[0], input.reference.features[0]);
  input.reference.features[0][0] = 99;
  assert.equal(v.doc.reference.features[0][0], 1);
  assert.deepEqual(v.doc.reference, { label: 'L', metric: 'euclidean', scale: 'standardize', features: [[1, 2], [3, 4], [5, 7]], bits: null, width: null });
  assert.equal(validateAtlas(v.doc).ok, true, 'the clean copy is itself a valid document');
  const w = validateAtlas(docWith(2, { metric: 'tanimoto', width: 8, bits: [[0, 7], []] }));
  assert.deepEqual(w.doc.reference, { label: null, metric: 'tanimoto', scale: null, features: null, bits: [[0, 7], []], width: 8 });
  assert.equal(validateAtlas({ ids: ['a'], x: [0], y: [0] }).doc.reference, null);
});

test('warnings say what is odd about a reference without refusing it', () => {
  const same = validateAtlas(docWith(3, { metric: 'euclidean', features: [[1, 5], [2, 5], [3, 5]] }));
  assert.equal(same.ok, true);
  assert.ok(same.warnings.some((w) => w.includes('1 of the 2 numbers are the same for every point')), same.warnings.join('|'));
  const all = validateAtlas(docWith(2, { metric: 'euclidean', features: [[1, 5], [1, 5]] }));
  assert.ok(all.warnings.some((w) => w.includes('every distance is zero')));
  const empty = validateAtlas(docWith(3, { metric: 'tanimoto', width: 4, bits: [[], [0], []] }));
  assert.ok(empty.warnings.some((w) => w.includes('2 points have no bit on')), empty.warnings.join('|'));
  const none = validateAtlas(docWith(2, { metric: 'tanimoto', width: 4, bits: [[], []] }));
  assert.ok(none.warnings.some((w) => w.includes('no point has a bit on')));
});

test('the size limits of a reference are enforced before the rows are read', () => {
  const n = 200000, d = 26; // 5,200,000 numbers, over the 5,000,000 allowed
  const big = { ids: Array.from({ length: n }, (_, i) => `p${i}`), x: new Array(n).fill(0), y: new Array(n).fill(0), reference: { metric: 'euclidean', features: new Array(n).fill(null) } };
  const first = new Array(d).fill(0); // the first row fixes how many numbers each point has; the rest are never read
  const v2 = validateAtlas({ ...big, reference: { metric: 'euclidean', features: [first, ...new Array(n - 1).fill(null)] } });
  assert.equal(v2.ok, false);
  assert.equal(v2.errors.length, 1, 'the rows are not looked at');
  assert.ok(v2.errors[0].includes(`more than ${LIMITS.referenceCells} values`), v2.errors[0]);
  assert.equal(validateAtlas({ ...big, reference: { metric: 'euclidean', features: new Array(n).fill(null) } }).errors[0], 'reference.features[0] must be a non-empty list of numbers');
  const rows = Math.ceil(LIMITS.bits / LIMITS.bitWidth) + 1;
  const full = Array.from({ length: LIMITS.bitWidth }, (_, i) => i);
  const v3 = validateAtlas({ ids: Array.from({ length: rows }, (_, i) => `p${i}`), x: new Array(rows).fill(0), y: new Array(rows).fill(0), reference: { metric: 'tanimoto', width: LIMITS.bitWidth, bits: Array.from({ length: rows }, () => full) } });
  assert.equal(v3.ok, false);
  assert.ok(v3.errors.some((e) => e.includes(`makes more than ${LIMITS.bits} bits in all`)), v3.errors.join('|'));
});

test('a frozen reference is checked without being touched, and the record carries its kind and size but not its rows', () => {
  const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
  const d = deepFreeze(docWith(3, { metric: 'euclidean', features: [[0, 1], [1, 2], [2, 4]] }));
  const v = validateAtlas(d);
  assert.equal(v.ok, true);
  const p = provenance(d);
  assert.deepEqual(p.counts.reference, { kind: 'features', metric: 'euclidean', size: 2 });
  assert.ok(!JSON.stringify(p).includes('[[0,1]'));
  assert.deepEqual(provenance(docWith(2, { metric: 'tanimoto', width: 64, bits: [[1], [2]] })).counts.reference, { kind: 'bits', metric: 'tanimoto', size: 64 });
  assert.equal(provenance({ ids: ['a'], x: [0], y: [0] }).counts.reference, undefined);
});

test('the record changes when any number of the reference, its metric, its scale or its width changes, and not otherwise', () => {
  const h = (ref) => provenance(docWith(3, ref)).inputSha256;
  const base = { metric: 'euclidean', features: [[0, 1], [1, 2], [2, 4]] };
  const ref = h(base);
  assert.equal(h(JSON.parse(JSON.stringify(base))), ref);
  assert.notEqual(h({ ...base, features: [[0, 1], [1, 2], [2, 4.0000001]] }), ref);
  assert.notEqual(h({ ...base, metric: 'manhattan' }), ref);
  assert.notEqual(h({ ...base, scale: 'standardize' }), ref);
  assert.notEqual(h({ ...base, label: 'x' }), ref);
  assert.equal(h({ ...base, scale: 'none' }), ref, 'writing the default out changes nothing');
  const b = { metric: 'tanimoto', width: 16, bits: [[0], [1], [2]] };
  assert.notEqual(h({ ...b, width: 32 }), h(b));
  assert.notEqual(h({ ...b, bits: [[0], [1], [3]] }), h(b));
  assert.notEqual(provenance(docWith(3, base)).inputSha256, provenance({ ...docWith(3, base), reference: undefined }).inputSha256, 'a document with a reference differs from one without');
});
