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
