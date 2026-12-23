import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { provenance, validateAtlas, VERSION } from '../src/core.js';
import { sha256 } from '../src/sha256.js';

const demo = JSON.parse(readFileSync(new URL('../demo/atlas.json', import.meta.url), 'utf8'));
const base = () => ({
  title: 'T', axes: ['u', 'v'], ids: ['a', 'b', 'c'], x: [0, 1, 2], y: [2, 1, 0],
  columns: { s: { type: 'number', label: 'S', unit: 'k', values: [1, null, 3] }, k: { type: 'category', categories: ['p', 'q'], values: ['q', 'p', null] } },
  marks: { m: { label: 'M', ids: ['a', 'c'] } },
});

// I pinned these on 11 December 2026. The rules hash changes when a definition or a limit changes, and I change it here in the
// same commit, on purpose. The input hash of the demo changes when the demo data or the way a document is cleaned changes.
const PIN = { rules: '3fa6464d8e164687b70877a943d99cc1eb062e622ebc11acbbfecb6d05d275a8', demo: 'b357aa564e5498b649c93234e9c020df18e8ff60fe85b4636753e8c9434cdad8' };

test('the hash function agrees with node:crypto on texts of every length near a block boundary, and with the published vectors', () => {
  const ref = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
  assert.equal(sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (let n = 0; n < 200; n++) assert.equal(sha256('x'.repeat(n)), ref('x'.repeat(n)), `length ${n}`);
  assert.equal(sha256('é€😀'), ref('é€😀'));
});

test('the record names the tool, the version, the counts and two hashes, and holds no date', () => {
  const p = provenance(base());
  assert.equal(p.tool, 'chemspace-atlas');
  assert.equal(p.version, VERSION);
  assert.deepEqual(p.counts, { points: 3, columns: 2, marks: 1, marked: 2 });
  assert.match(p.inputSha256, /^[0-9a-f]{64}$/);
  assert.match(p.rulesSha256, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(p).match(/20\d\d-\d\d-\d\d/));
  assert.equal(p.rules.limits.points, 200000);
});

test('the same content gives the same record whatever the order of the keys', () => {
  const a = base();
  const b = { marks: { m: { ids: ['a', 'c'], label: 'M' } }, columns: { k: { values: ['q', 'p', null], categories: ['p', 'q'], type: 'category' }, s: { values: [1, null, 3], unit: 'k', label: 'S', type: 'number' } }, y: [2, 1, 0], x: [0, 1, 2], ids: ['a', 'b', 'c'], axes: ['u', 'v'], title: 'T' };
  assert.deepEqual(provenance(a), provenance(b));
});

test('a document and the same document with its defaults written out give the same record', () => {
  const lean = { ids: ['a', 'b'], x: [0, 1], y: [0, 1], columns: { k: { type: 'category', values: ['q', 'p'] } } };
  const full = { title: null, axes: ['x', 'y'], ids: ['a', 'b'], x: [0, 1], y: [0, 1], columns: { k: { type: 'category', label: null, unit: null, categories: ['p', 'q'], values: ['q', 'p'] } }, marks: {} };
  assert.deepEqual(provenance(lean), provenance(full));
});

test('any change of an id, a coordinate, the order of the points, a value, a category order, a label, a unit, a mark or a title changes the input hash', () => {
  const h = (d) => provenance(d).inputSha256;
  const ref = h(base());
  const changes = {
    id: (d) => { d.ids[1] = 'z'; },
    x: (d) => { d.x[1] = 1.0000001; },
    y: (d) => { d.y[0] = 2.5; },
    order: (d) => { for (const k of ['ids', 'x', 'y']) [d[k][0], d[k][1]] = [d[k][1], d[k][0]]; d.columns.s.values = [null, 1, 3]; d.columns.k.values = ['p', 'q', null]; d.marks.m.ids = ['b', 'c']; },
    number: (d) => { d.columns.s.values[0] = 1.5; },
    missing: (d) => { d.columns.s.values[1] = 2; },
    categoryValue: (d) => { d.columns.k.values[0] = 'p'; },
    categoryOrder: (d) => { d.columns.k.categories = ['q', 'p']; },
    label: (d) => { d.columns.s.label = 'S2'; },
    unit: (d) => { d.columns.s.unit = 'm'; },
    markIds: (d) => { d.marks.m.ids = ['a']; },
    markLabel: (d) => { d.marks.m.label = 'N'; },
    title: (d) => { d.title = 'U'; },
    axes: (d) => { d.axes = ['u', 'w']; },
    column: (d) => { delete d.columns.k; },
  };
  const seen = new Set([ref]);
  for (const [name, f] of Object.entries(changes)) {
    const d = base();
    f(d);
    const v = h(d);
    assert.notEqual(v, ref, name);
    assert.ok(!seen.has(v), `${name} gives the same hash as another change`);
    seen.add(v);
  }
});

test('a number is hashed as the number it is, not as the text it was written as', () => {
  const a = base(), b = base();
  a.x = [0, 1, 2];
  b.x = JSON.parse('[0.0, 1.00, 2e0]');
  assert.deepEqual(provenance(a), provenance(b));
});

test('a document that cannot be drawn has no record', () => {
  assert.throws(() => provenance({ ids: [] }), /cannot be summarised/);
  assert.throws(() => provenance(null), RangeError);
  const d = base(); d.x[0] = 'a';
  assert.throws(() => provenance(d), (e) => e instanceof RangeError && e.message.includes('x[0]'));
});

test('pinned: the hash of the rules, and the hash of the demo document', () => {
  const p = provenance(demo);
  assert.equal(p.rulesSha256, PIN.rules, 'the rules changed; if that was meant, change the pin in this commit');
  assert.equal(p.inputSha256, PIN.demo, 'the demo document changed; if that was meant, change the pin in this commit');
  assert.deepEqual(p.counts, { points: 20000, columns: 5, marks: 2, marked: 180, reference: { kind: 'features', metric: 'euclidean', size: 6 } });
});

test('the rules text states every number the code uses', () => {
  const r = provenance(base()).rules;
  assert.match(r.colour, /64 equal steps/);
  assert.match(r.colour, /first 8 categories/);
  assert.match(r.colour, /2nd and 98th percentile/);
  assert.match(r.filter, /min <= value <= max/);
  assert.match(r.quantile, /linear interpolation/);
  assert.match(r.nearest, /ties by position in the file/);
  assert.match(r.reference, /Euclidean, Manhattan or cosine/);
  assert.match(r.reference, /mean 0 and standard deviation 1 over all points/);
  assert.match(r.reference, /1 minus the Tanimoto similarity/);
  assert.match(r.check, /ordered by distance and then by position in the file/);
  assert.match(r.check, /Venna and Kaski/);
  assert.match(r.check, /Spearman/);
  assert.match(r.check, /seeded generator and said to be a sample/);
});

test('a valid document keeps its record after it was checked', () => {
  const d = base();
  const v = validateAtlas(d);
  assert.equal(v.ok, true);
  assert.equal(provenance(v.doc).inputSha256, provenance(d).inputSha256, 'the record of the cleaned copy is the record of the input');
});
