import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, parseCsv, atlasFromCsv, validateAtlas, buildAtlas } from '../src/core.js';

test('parseCsv reads plain fields, quoted fields with commas, doubled quotes and line breaks, and either kind of line end', () => {
  assert.deepEqual(parseCsv('a,b,c\n1,2,3\n'), [['a', 'b', 'c'], ['1', '2', '3']]);
  assert.deepEqual(parseCsv('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a,b\r1,2'), [['a', 'b'], ['1', '2']], 'a lone CR ends a line');
  assert.deepEqual(parseCsv('a,b\n"x,y","say ""hi"""\n'), [['a', 'b'], ['x,y', 'say "hi"']]);
  assert.deepEqual(parseCsv('a,b\n"two\nlines",z'), [['a', 'b'], ['two\nlines', 'z']]);
  assert.deepEqual(parseCsv('a,b\n"",z'), [['a', 'b'], ['', 'z']], 'a quoted empty field is an empty field');
  assert.deepEqual(parseCsv('a,b,c\n1,,\n'), [['a', 'b', 'c'], ['1', '', '']]);
  assert.deepEqual(parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']], 'a comma at the very end leaves an empty field');
  assert.deepEqual(parseCsv('﻿a,b\n1,2'), [['a', 'b'], ['1', '2']], 'a byte-order mark is dropped');
  assert.deepEqual(parseCsv('a,b\n\n1,2\n\n'), [['a', 'b'], ['1', '2']], 'blank lines are skipped');
  assert.deepEqual(parseCsv('a,b\nx"y,z'), [['a', 'b'], ['x"y', 'z']], 'a quote in the middle of a field is an ordinary character');
  assert.deepEqual(parseCsv('a,b\n 1 , 2 '), [['a', 'b'], [' 1 ', ' 2 ']], 'spaces are kept');
});

test('parseCsv refuses what it cannot read exactly, and says where', () => {
  assert.throws(() => parseCsv('a,b\n"open,1'), /never closed/);
  assert.throws(() => parseCsv('a,b\n1,2,3'), /CSV line 2 has 3 fields, the header has 2/);
  assert.throws(() => parseCsv('a,b,c\n1,2'), /CSV line 2 has 2 fields, the header has 3/);
  assert.throws(() => parseCsv('a,b\n"x"y,z'), /text after the closing quote/);
  assert.throws(() => parseCsv('a,b\n"x" ,z'), /text after the closing quote/);
  assert.throws(() => parseCsv(''), /empty/);
  assert.throws(() => parseCsv('\n\n'), /empty/);
  assert.throws(() => parseCsv(5), /given as text/);
  assert.throws(() => parseCsv(null), /given as text/);
  assert.throws(() => parseCsv('a'.repeat(LIMITS.csvChars + 1)), /longer than 50000000 characters/);
  for (const bad of ['a,b\n"open', '"', 'a\n"\n']) assert.throws(() => parseCsv(bad), RangeError, JSON.stringify(bad));
});

const TABLE = [
  'name,u,v,score,class,source',
  'm1,0.5,1.5,2.5,hi,lab',
  'm2,-1,2e0,,lo,lab',
  'm3,.25,+3,4,,pub',
  'm4,10,-0.5,5,hi,pub',
].join('\n');
const SPEC = { id: 'name', x: 'u', y: 'v', title: 'From a table', axes: ['u', 'v'], numbers: [{ column: 'score', label: 'Score', unit: 'a.u.' }], categories: [{ column: 'class', categories: ['hi', 'lo'] }], marks: [{ column: 'source', equals: 'lab', name: 'lab', label: 'In the lab' }, { column: 'source', equals: 'pub', name: 'pub' }] };

test('atlasFromCsv builds a document: numbers, empty cells as no value, categories, marks by exact match', () => {
  const d = atlasFromCsv(TABLE, SPEC);
  assert.deepEqual(d.ids, ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(d.x, [0.5, -1, 0.25, 10]);
  assert.deepEqual(d.y, [1.5, 2, 3, -0.5]);
  assert.equal(d.title, 'From a table');
  assert.deepEqual({ ...d.columns.score }, { type: 'number', values: [2.5, null, 4, 5], label: 'Score', unit: 'a.u.' });
  assert.deepEqual({ ...d.columns.class }, { type: 'category', values: ['hi', 'lo', null, 'hi'], categories: ['hi', 'lo'] });
  assert.deepEqual({ ...d.marks.lab }, { ids: ['m1', 'm2'], label: 'In the lab' });
  assert.deepEqual({ ...d.marks.pub }, { ids: ['m3', 'm4'] });
  const v = validateAtlas(d);
  assert.equal(v.ok, true, v.errors.join('; '));
  const a = buildAtlas(v.doc);
  assert.equal(a.n, 4);
  assert.ok(Number.isNaN(a.col('score').values[1]));
});

test('atlasFromCsv: a column can be renamed, the header is trimmed, and a table with only id, x and y is enough', () => {
  const d = atlasFromCsv(' id , x , y , z \na,1,2,3\nb,4,5,6', { id: 'id', x: 'x', y: 'y', numbers: [{ column: 'z', name: 'height' }] });
  assert.deepEqual(d.ids, ['a', 'b']);
  assert.deepEqual(Object.keys(d.columns), ['height']);
  const min = atlasFromCsv('i,p,q\nr,1,2', { id: 'i', x: 'p', y: 'q' });
  assert.deepEqual(min, { ids: ['r'], x: [1], y: [2] });
  assert.equal(validateAtlas(min).ok, true);
});

test('atlasFromCsv refuses a table that does not fit its description', () => {
  const bad = [
    [TABLE, { ...SPEC, id: 'nope' }, /no column "nope" \(id\)/],
    [TABLE, { ...SPEC, x: 'class' }, /CSV line 2: class "hi" is not a number/],
    [TABLE, { ...SPEC, numbers: [{ column: 'source' }] }, /CSV line 2: source "lab" is not a number/],
    [TABLE, { ...SPEC, numbers: [{ column: 'score' }, { column: 'score' }] }, /name "score" is used twice/],
    [TABLE, { ...SPEC, categories: [{ column: 'class', name: 'score' }] }, /name "score" is used twice/],
    [TABLE, { ...SPEC, marks: [{ column: 'source', equals: 'lab' }, { column: 'source', equals: 'pub' }] }, /name "source" is used twice/],
    [TABLE, { ...SPEC, numbers: [{ column: 5 }] }, /column name must be text/],
    [TABLE, { ...SPEC, id: 3 }, /column name must be text/],
    ['a,a,b\n1,2,3', { id: 'a', x: 'a', y: 'b' }, /column "a" twice/],
    [TABLE, null, /must be an object/],
    [TABLE, 'name', /must be an object/],
    ['i,p,q\nr,1', { id: 'i', x: 'p', y: 'q' }, /CSV line 2 has 2 fields/],
    ['i,p,q\nr,1,', { id: 'i', x: 'p', y: 'q' }, /CSV line 2: q "" is not a number/],
  ];
  for (const [text, spec, re] of bad) assert.throws(() => atlasFromCsv(text, spec), (e) => e instanceof RangeError && re.test(e.message), `${re}`);
});

test('what counts as a number in a cell: a sign, digits, a point, an exponent; nothing else', () => {
  const read = (cell) => atlasFromCsv(`i,p,q\nr,${cell},0`, { id: 'i', x: 'p', y: 'q' }).x[0];
  for (const [cell, want] of [['1', 1], ['-1', -1], ['+1', 1], ['1.5', 1.5], ['.5', 0.5], ['5.', 5], ['1e3', 1000], ['1E-3', 0.001], ['-2.5e+2', -250], [' 7 ', 7], ['0', 0], ['-0', -0]]) assert.equal(read(cell), want, cell);
  for (const cell of ['NaN', 'Infinity', '-Infinity', '0x10', '1e', 'e3', '1,5', '"1,5"', '1_000', '1 2', '--1', '+-1', '.', '-', 'true', '1/2', '١٢', '1e5e5']) assert.throws(() => read(cell), RangeError, cell);
});

test('a number too large for the document is read, then refused by the validator that names the place', () => {
  const d = atlasFromCsv('i,p,q\nr,1e400,0', { id: 'i', x: 'p', y: 'q' });
  assert.equal(d.x[0], Infinity);
  const v = validateAtlas(d);
  assert.equal(v.ok, false);
  assert.match(v.errors[0], /x\[0\] the coordinate must be a finite number/);
});

test('an id with spaces at its ends is read as it is and refused by the validator, not trimmed', () => {
  const d = atlasFromCsv('i,p,q\n" r ",1,2', { id: 'i', x: 'p', y: 'q' });
  assert.deepEqual(d.ids, [' r ']);
  assert.match(validateAtlas(d).errors[0], /spaces at its ends/);
});

test('a mark takes the rows whose cell is exactly the given text, not those that contain it, and a name that does not occur marks nothing', () => {
  const d = atlasFromCsv('i,p,q,s\na,1,2,lab\nb,2,3,lab2\nc,3,4,Lab\nd,4,5, lab', { id: 'i', x: 'p', y: 'q', marks: [{ column: 's', equals: 'lab', name: 'm' }, { column: 's', equals: 'none', name: 'z' }] });
  assert.deepEqual(d.marks.m.ids, ['a']);
  assert.deepEqual(d.marks.z.ids, []);
});

const REF_CSV = 'id,x,y,a,b,fp,bitstr\np1,0,0,1,2,0 3 7,10010001\np2,1,1,3,4,,00000000\np3,2,0,5.5,-6,7,00000001\n';
const refSpec = (reference) => ({ id: 'id', x: 'x', y: 'y', reference });

test('the original space is read from columns of numbers, as the numbers they are', () => {
  const d = atlasFromCsv(REF_CSV, refSpec({ features: ['a', 'b'], metric: 'manhattan', scale: 'standardize', label: 'two numbers' }));
  assert.deepEqual(d.reference, { label: 'two numbers', metric: 'manhattan', scale: 'standardize', features: [[1, 2], [3, 4], [5.5, -6]] });
  const v = validateAtlas(d);
  assert.equal(v.ok, true, v.errors.join('; '));
  const raw = validateAtlas(atlasFromCsv(REF_CSV, refSpec({ features: ['a', 'b'], metric: 'manhattan' })));
  assert.equal(buildAtlas(raw.doc).reference.dist(0, 2), 4.5 + 8, 'the first and third rows are 4.5 and 8 apart in the two numbers');
  assert.notEqual(buildAtlas(v.doc).reference.dist(0, 2), 12.5, 'scaling changes it');
});

test('fingerprints are read from positions, with the width given, or from a text of 0 and 1, with the width taken from it', () => {
  const p = atlasFromCsv(REF_CSV, refSpec({ bits: 'fp', width: 8 }));
  assert.deepEqual(p.reference, { metric: 'tanimoto', width: 8, bits: [[0, 3, 7], [], [7]] });
  assert.equal(validateAtlas(p).ok, true);
  const s = atlasFromCsv(REF_CSV, refSpec({ bits: 'bitstr', form: 'string' }));
  assert.deepEqual(s.reference, { metric: 'tanimoto', width: 8, bits: [[0, 3, 7], [], [7]] });
  assert.deepEqual(atlasFromCsv(REF_CSV, refSpec({ bits: 'bitstr', form: 'string', width: 8 })).reference.width, 8);
  const a = buildAtlas(validateAtlas(p).doc).reference, b = buildAtlas(validateAtlas(s).doc).reference;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) assert.equal(a.dist(i, j), b.dist(i, j));
  assert.equal(a.dist(0, 2), 1 - 1 / 3, 'bits {0,3,7} and {7} share one of three');
});

test('a description of the original space that cannot be followed is refused, with the place', () => {
  const t = (reference, re) => assert.throws(() => atlasFromCsv(REF_CSV, refSpec(reference)), re, JSON.stringify(reference));
  t(5, /must be an object/);
  t({ metric: 'euclidean' }, /not both and not neither/);
  t({ features: ['a'], bits: 'fp', width: 8 }, /not both and not neither/);
  t({ features: [], metric: 'euclidean' }, /non-empty list/);
  t({ features: 'a', metric: 'euclidean' }, /non-empty list/);
  t({ features: ['zz'], metric: 'euclidean' }, /no column "zz"/);
  t({ features: ['a'], metric: 'euclidean', form: 'string' }, /belong to "bits"/);
  t({ features: ['a'], metric: 'euclidean', colour: 1 }, /unknown field "colour"/);
  t({ bits: 'fp' }, /need a "width"/);
  t({ bits: 'fp', width: 8, form: 'hex' }, /"positions" or "string"/);
  t({ bits: 'fp', width: 8, scale: 'none' }, /"scale" belongs to "features"/);
  t({ bits: 'nope', width: 8 }, /no column "nope"/);
  t({ bits: 'bitstr', form: 'string', width: 9 }, /"width" is 9 and the fingerprints have 8 characters/);
  assert.throws(() => atlasFromCsv('id,x,y,a\np1,0,0,1\np2,1,1,\n', refSpec({ features: ['a'], metric: 'euclidean' })), /CSV line 3: "a" is empty \(every point needs every number/);
  assert.throws(() => atlasFromCsv('id,x,y,a\np1,0,0,1\np2,1,1,x\n', refSpec({ features: ['a'], metric: 'euclidean' })), /CSV line 3: a "x" is not a number/);
  assert.throws(() => atlasFromCsv('id,x,y,fp\np1,0,0,1 b\n', refSpec({ bits: 'fp', width: 8 })), /CSV line 2: "b" is not a bit position/);
  assert.throws(() => atlasFromCsv('id,x,y,fp\np1,0,0,1.5\n', refSpec({ bits: 'fp', width: 8 })), /"1.5" is not a bit position/);
  assert.throws(() => atlasFromCsv('id,x,y,fp\np1,0,0,-1\n', refSpec({ bits: 'fp', width: 8 })), /"-1" is not a bit position/);
  assert.throws(() => atlasFromCsv('id,x,y,s\np1,0,0,0101\np2,1,1,010\n', refSpec({ bits: 's', form: 'string' })), /CSV line 3: the fingerprint has 3 characters and the first has 4/);
  assert.throws(() => atlasFromCsv('id,x,y,s\np1,0,0,01a1\n', refSpec({ bits: 's', form: 'string' })), /holds only 0 and 1/);
  assert.throws(() => atlasFromCsv('id,x,y,s\np1,0,0,\n', refSpec({ bits: 's', form: 'string' })), /cannot be empty/);
});

test('what the adapter leaves for the validator is still refused there: positions out of order, a width too small, a metric that does not fit', () => {
  const out = (csv, reference) => validateAtlas(atlasFromCsv(csv, refSpec(reference)));
  assert.match(out('id,x,y,fp\np1,0,0,3 1\n', { bits: 'fp', width: 8 }).errors.join('|'), /ascending order/);
  assert.match(out('id,x,y,fp\np1,0,0,9\n', { bits: 'fp', width: 8 }).errors.join('|'), /outside 0 to 7/);
  assert.match(out('id,x,y,a\np1,0,0,1\n', { features: ['a'], metric: 'tanimoto' }).errors.join('|'), /Tanimoto belongs to "bits"/);
  assert.match(out('id,x,y,a\np1,0,0,1\n', { features: ['a'] }).errors.join('|'), /"metric" must be one of/);
});
