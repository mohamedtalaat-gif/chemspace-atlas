import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITS, validateAtlas, buildAtlas, provenance } from '../src/core.js';

const hostile = JSON.parse(readFileSync(new URL('./hostile.json', import.meta.url), 'utf8'));
const base = () => ({ ids: ['a', 'b'], x: [0, 1], y: [0, 1] });
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };

test('every hostile document is refused with a message that names the place and the reason, and nothing is returned from it', () => {
  assert.ok(hostile.documents.length >= 60);
  for (const c of hostile.documents) {
    let v;
    assert.doesNotThrow(() => { v = validateAtlas(c.value); }, c.name);
    assert.equal(v.ok, false, c.name);
    assert.equal(v.doc, null, `${c.name}: a refused document returns no copy`);
    assert.ok(v.errors.some((e) => e.includes(c.expect)), `${c.name}: wanted "${c.expect}" in ${JSON.stringify(v.errors)}`);
    assert.throws(() => provenance(c.value), (e) => e instanceof RangeError && e.message.length > 20, `${c.name}: no record for a refused document`);
  }
});

test('every hostile name is different, so no case is counted twice', () => {
  const names = hostile.documents.map((c) => c.name);
  assert.equal(new Set(names).size, names.length);
});

test('values JSON cannot carry are refused too: NaN and the infinities, in a coordinate and in a number column', () => {
  for (const [name, v] of [['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity]]) {
    for (const axis of ['x', 'y']) {
      const d = base(); d[axis][1] = v;
      const r = validateAtlas(d);
      assert.equal(r.ok, false, `${axis} ${name}`);
      assert.ok(r.errors.some((e) => e.includes(`${axis}[1] the coordinate must be a finite number`)), `${axis} ${name}: ${r.errors}`);
    }
    const d = { ...base(), columns: { v: { type: 'number', values: [1, v] } } };
    const r = validateAtlas(d);
    assert.equal(r.ok, false, `column ${name}`);
    assert.ok(r.errors.some((e) => e.includes('the value must be a finite number') && e.includes('use null for no value')), `column ${name}: ${r.errors}`);
  }
  assert.equal(JSON.parse('{"ids":["a"],"x":[1e999],"y":[0]}').x[0], Infinity);
  assert.equal(validateAtlas(JSON.parse('{"ids":["a"],"x":[1e999],"y":[0]}')).ok, false, 'a number too large to be one is refused the same way');
});

test('the largest number allowed is allowed, and negative zero is a number like any other', () => {
  const d = { ids: ['a', 'b'], x: [1e9, -1e9], y: [-0, 0], columns: { v: { type: 'number', values: [1e9, -1e9] } } };
  assert.equal(validateAtlas(d).ok, true);
  assert.equal(validateAtlas({ ...d, x: [1e9 + 1, 0] }).ok, false);
});

test('a name or key that matches an object member is a plain refusal, not a way into the object', () => {
  for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'prototype']) {
    for (const where of ['columns', 'marks']) {
      const inner = where === 'columns' ? '{"type":"number","values":[1,2]}' : '{"ids":[]}';
      const v = validateAtlas(JSON.parse(`{"ids":["a","b"],"x":[0,1],"y":[0,1],"${where}":{${JSON.stringify(key)}:${inner}}}`));
      assert.equal(v.ok, false, `${where} ${key}`);
      assert.ok(v.errors.some((e) => e.includes('a name starts with a letter')), `${where} ${key}: ${v.errors}`);
    }
    const top = validateAtlas(JSON.parse(`{"ids":["a"],"x":[0],"y":[0],${JSON.stringify(key)}:1}`));
    assert.equal(top.ok, false, `top ${key}`);
    assert.ok(top.errors.some((e) => e.includes(`unknown field "${key}"`)), `top ${key}: ${top.errors}`);
  }
  assert.equal(({}).polluted, undefined, 'nothing was added to Object.prototype');
});

test('a category value that matches an object member is just a category', () => {
  const v = validateAtlas({ ids: ['a', 'b', 'c'], x: [0, 1, 2], y: [0, 0, 0], columns: { k: { type: 'category', values: ['__proto__', 'constructor', 'toString'] } } });
  assert.equal(v.ok, true, v.errors.join('; '));
  const a = buildAtlas(v.doc);
  assert.deepEqual(Array.from(a.col('k').codes), [0, 1, 2]);
  assert.deepEqual(a.col('k').categories, ['__proto__', 'constructor', 'toString']);
  assert.equal(a.index('__proto__'), -1, 'an id lookup is a map lookup, not an object lookup');
  const ids = buildAtlas(validateAtlas({ ids: ['__proto__', 'constructor'], x: [0, 1], y: [0, 1] }).doc);
  assert.equal(ids.index('__proto__'), 0);
  assert.equal(ids.index('constructor'), 1);
  assert.equal(ids.index('toString'), -1);
});

test('only the first three problems of a list are named, the rest are counted', () => {
  const d = { ids: Array.from({ length: 150 }, (_, i) => `p${i}`), x: Array.from({ length: 150 }, () => 'bad'), y: Array.from({ length: 150 }, () => 0) };
  const v = validateAtlas(d);
  assert.equal(v.ok, false);
  assert.equal(v.errors.length, 4);
  assert.ok(v.errors[0].startsWith('x[0] ') && v.errors[1].startsWith('x[1] ') && v.errors[2].startsWith('x[2] '));
  assert.equal(v.errors[3], 'x has 147 more problems like these');
});

test('the list of problems stops at its cap and says so', () => {
  const columns = {};
  for (let i = 0; i < 50; i++) columns[`c${i}`] = { type: 'x', one: 1, two: 2, three: 3, values: [1, 2] };
  const v = validateAtlas({ ...base(), columns });
  assert.equal(v.ok, false);
  assert.equal(v.errors.length, LIMITS.problems + 1);
  assert.match(v.errors.at(-1), /stops at the first 100 problems/);
});

test('more points than the limit are refused before anything else is looked at', () => {
  const n = LIMITS.points + 1;
  const v = validateAtlas({ ids: Array.from({ length: n }, (_, i) => `p${i}`), x: [], y: [] });
  assert.equal(v.ok, false);
  assert.deepEqual(v.errors, [`more than ${LIMITS.points} points (${n})`]);
  const edge = validateAtlas({ ids: Array.from({ length: LIMITS.points }, (_, i) => `p${i}`), x: new Array(LIMITS.points).fill(0), y: new Array(LIMITS.points).fill(0) });
  assert.equal(edge.ok, true, 'exactly the limit is accepted');
});

test('more values than the limit are refused before the columns are read', () => {
  const n = 100001;
  const columns = {};
  for (let i = 0; i < 50; i++) columns[`c${i}`] = { type: 'number', values: [] };
  const v = validateAtlas({ ids: Array.from({ length: n }, (_, i) => `p${i}`), x: new Array(n).fill(0), y: new Array(n).fill(0), columns });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('50 columns of 100001 points are more than 5000000 values in all')), v.errors.join('; '));
});

test('a frozen document is checked without being touched', () => {
  const d = deepFreeze({ title: 'f', ids: ['a', 'b'], x: [0, 1], y: [0, 1], columns: { v: { type: 'number', values: [1, null] }, k: { type: 'category', values: ['u', null] } }, marks: { m: { ids: ['a'] } } });
  const v = validateAtlas(d);
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.equal(Object.isFrozen(v.doc), false, 'the copy is a new object');
  v.doc.ids.push('z'); // the copy can be changed without an error
  assert.equal(d.ids.length, 2);
});

test('plain text from anywhere in the Unicode range is accepted as an id or a category when it has no control character or edge space', () => {
  const ids = ['é', '😀', '化合物', 'a b', 'A', 'a', 'x', 'ß'];
  const v = validateAtlas({ ids, x: ids.map((_, i) => i), y: ids.map(() => 0), columns: { k: { type: 'category', values: ids } } });
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.equal(validateAtlas({ ids: ['a\u0085b'], x: [0], y: [0] }).ok, true, 'U+0085 is not an ASCII control character');
  assert.equal(validateAtlas({ ids: ['a\u007fb'], x: [0], y: [0] }).ok, false, 'DEL is');
});

test('names of columns and marks: letters first, then letters, digits and _ . : -, up to 60', () => {
  for (const name of ['a', 'Score2', 'a.b', 'a:b', 'a-b', 'a_b', 'A'.repeat(60)]) assert.equal(validateAtlas({ ...base(), columns: { [name]: { type: 'number', values: [1, 2] } } }).ok, true, name);
  for (const name of ['', '_a', '9a', 'a b', 'a/b', 'é', 'A'.repeat(61), 'a\n']) assert.equal(validateAtlas({ ...base(), columns: { [name]: { type: 'number', values: [1, 2] } } }).ok, false, JSON.stringify(name));
});
