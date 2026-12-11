/*!
 * chemspace-atlas, the calculation. No DOM, so it runs in Node and in the browser alike.
 *
 * A map of points (a two-dimensional embedding, computed somewhere else) with columns of values for each point. This file
 * checks the document without repairing it, compiles it into typed arrays, and holds everything the page does with it that
 * is arithmetic: filters, colour bins, summaries of a selection, the nearest points to a position, the points inside a
 * lasso, and the view (zoom and pan). Nothing is fitted or embedded here. MIT licence.
 */

import { sha256 } from './sha256.js';
import { buildReference } from './reference.js';

export const VERSION = '1.1.0'; // the same as package.json; a test keeps the two equal

// What a file may hold. Larger files are refused, not cut.
export const LIMITS = Object.freeze({
  points: 200000, columns: 50, categories: 50, marks: 8, cells: 5e6, chars: 200, maxAbs: 1e9, problems: 100, csvChars: 50e6,
  features: 1000, referenceCells: 5e6, bitWidth: 65536, bits: 1e7,
});
export const BINS = 64; // colour steps of a numeric column
export const NEIGHBOURS = 10; // how many nearest points the page lists for a query
export const SLOTS = 8; // categories that get a colour of their own; the rest share one
export const MISSING = 255; // the colour slot of a point without a value

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const missing = (x) => x === null || x === undefined;
const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const CONTROL = /[\u0000-\u001f\u007f]/;
const NAME = /^[A-Za-z][A-Za-z0-9_.:-]{0,59}$/;
const RESERVED = new Set(['constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty']);
const SHOWN = (v) => (typeof v === 'string' ? JSON.stringify(v.length > 30 ? `${v.slice(0, 30)}...` : v) : Array.isArray(v) ? 'a list' : isObj(v) ? 'an object' : String(v));

/** A plain-text field: a string without control characters, at most LIMITS.chars long. Returns a problem or ''. */
function textProblem(v, what, { allowEdges = false } = {}) {
  if (typeof v !== 'string') return `${what} must be text, not ${SHOWN(v)}`;
  if (v.length === 0) return `${what} cannot be empty`;
  if (v.length > LIMITS.chars) return `${what} is longer than ${LIMITS.chars} characters`;
  if (CONTROL.test(v)) return `${what} contains a control character`;
  if (!allowEdges && v !== v.trim()) return `${what} has spaces at its ends (nothing is trimmed for you)`;
  return '';
}
const numberProblem = (v, what) => (!finite(v) ? `${what} must be a finite number, not ${SHOWN(v)}` : Math.abs(v) > LIMITS.maxAbs ? `${what} is larger than ${LIMITS.maxAbs} in size` : '');

const DOC_KEYS = ['title', 'axes', 'ids', 'x', 'y', 'columns', 'marks', 'reference'];
const COL_KEYS = ['type', 'label', 'unit', 'values', 'categories'];
const MARK_KEYS = ['label', 'ids'];
const REF_KEYS = ['label', 'metric', 'scale', 'features', 'bits', 'width'];
export const DENSE_METRICS = Object.freeze(['euclidean', 'manhattan', 'cosine']);

/**
 * Check a document and return { ok, errors, warnings, doc }. `doc` is a clean copy (only the known fields, every optional
 * field a value or null, categories written out) when ok, otherwise null. Nothing is repaired: a number given as text, a
 * missing coordinate, an unknown field or a mark on an id that is not on the map are errors that name the place.
 *
 *   { title?, axes?: [text, text], ids: [text], x: [number], y: [number],
 *     columns?: { name: { type: 'number' | 'category', label?, unit?, values: [number | text | null], categories?: [text] } },
 *     marks?:   { name: { label?, ids: [text] } },
 *     reference?: { label?, metric: 'euclidean' | 'manhattan' | 'cosine', scale?: 'none' | 'standardize', features: [[number]] }
 *               | { label?, metric: 'tanimoto', bits: [[whole number]], width: whole number } }
 *
 * The lists ids, x, y and every column's values have the same length, one entry for each point. A point without a value in a
 * column has null there. `categories` fixes the order of the legend; without it the categories are sorted by name.
 *
 * `reference` is the original space the map was made from, in the same order as ids: a row of numbers for each point, or
 * the positions (ascending, from 0) of the bits that are on in a fingerprint of `width` bits. With it the page can measure
 * how well the map keeps the neighbours of each point (see fidelity.js). Every point needs every number; nothing is filled in.
 */
export function validateAtlas(doc) {
  const errors = [];
  const warnings = [];
  let more = false;
  const add = (m) => { if (errors.length < LIMITS.problems) errors.push(m); else more = true; };
  const done = (out) => {
    if (more) errors.push(`the list stops at the first ${LIMITS.problems} problems; more may follow`);
    return { ok: errors.length === 0, errors, warnings, doc: errors.length === 0 ? out : null };
  };
  /** Check every entry of a list; the first three problems are named, the rest are counted. */
  const each = (arr, what, check) => {
    let bad = 0;
    for (let i = 0; i < arr.length; i++) {
      const p = check(arr[i], i);
      if (p) { bad++; if (bad <= 3) add(`${what}[${i}] ${p}`); }
    }
    if (bad > 3) add(`${what} has ${bad - 3} more problems like these`);
    return bad === 0;
  };

  if (!isObj(doc)) { add('the document must be an object'); return done(null); }
  for (const k of Object.keys(doc)) if (!DOC_KEYS.includes(k)) add(`unknown field "${k}"`);
  const out = { title: null, axes: ['x', 'y'], ids: [], x: [], y: [], columns: Object.create(null), marks: Object.create(null), reference: null };

  if (!missing(doc.title)) { const p = textProblem(doc.title, 'title', { allowEdges: true }); if (p) add(p); else out.title = doc.title; }
  if (!missing(doc.axes)) {
    if (!Array.isArray(doc.axes) || doc.axes.length !== 2) add('"axes" must be a list of two texts, [horizontal, vertical]');
    else {
      const p = textProblem(doc.axes[0], 'axes[0]', { allowEdges: true }) || textProblem(doc.axes[1], 'axes[1]', { allowEdges: true });
      if (p) add(p); else out.axes = [doc.axes[0], doc.axes[1]];
    }
  }

  if (!Array.isArray(doc.ids) || doc.ids.length === 0) { add('"ids" must be a list with at least one point'); return done(null); }
  const n = doc.ids.length;
  if (n > LIMITS.points) { add(`more than ${LIMITS.points} points (${n})`); return done(null); }
  const seen = new Set();
  if (each(doc.ids, 'ids', (v) => {
    const p = textProblem(v, 'id');
    if (p) return p;
    if (seen.has(v)) return `"${v.length > 40 ? `${v.slice(0, 40)}...` : v}" is used twice`;
    seen.add(v);
    return '';
  })) out.ids = doc.ids.slice();

  for (const axis of ['x', 'y']) {
    if (!Array.isArray(doc[axis])) add(`"${axis}" must be a list of numbers`);
    else if (doc[axis].length !== n) add(`"${axis}" has ${doc[axis].length} entries and "ids" has ${n}; one entry for each point is needed`);
    else if (each(doc[axis], axis, (v) => numberProblem(v, 'the coordinate'))) out[axis] = doc[axis].slice();
  }

  if (!missing(doc.columns)) {
    if (!isObj(doc.columns)) add('"columns" must be an object');
    else {
      const names = Object.keys(doc.columns);
      if (names.length > LIMITS.columns) add(`more than ${LIMITS.columns} columns (${names.length})`);
      else if (names.length * n > LIMITS.cells) add(`${names.length} columns of ${n} points are more than ${LIMITS.cells} values in all`);
      else {
        for (const name of names) {
          const at = `column "${name.length > 40 ? `${name.slice(0, 40)}...` : name}"`;
          if (!NAME.test(name) || RESERVED.has(name)) { add(`${at}: a name starts with a letter and holds only letters, digits and _ . : - (up to 60), and is not a reserved word`); continue; }
          const c = doc.columns[name];
          if (!isObj(c)) { add(`${at}: not an object`); continue; }
          for (const k of Object.keys(c)) if (!COL_KEYS.includes(k)) add(`${at}: unknown field "${k}"`);
          const o = { type: null, label: null, unit: null, values: [], categories: null };
          let ok = true;
          if (c.type !== 'number' && c.type !== 'category') { add(`${at}: "type" must be "number" or "category", not ${SHOWN(c.type)}`); ok = false; } else o.type = c.type;
          for (const f of ['label', 'unit']) {
            if (missing(c[f])) continue;
            const p = textProblem(c[f], `${at}: ${f}`, { allowEdges: true });
            if (p) { add(p); ok = false; } else o[f] = c[f];
          }
          if (!Array.isArray(c.values)) { add(`${at}: "values" must be a list`); continue; }
          if (c.values.length !== n) { add(`${at}: "values" has ${c.values.length} entries and "ids" has ${n}`); continue; }
          if (o.type === 'number') {
            if (!missing(c.categories)) { add(`${at}: "categories" belongs to a category column`); ok = false; }
            if (!each(c.values, `${at} values`, (v) => (v === null ? '' : numberProblem(v, 'the value') ? `${numberProblem(v, 'the value')} (use null for no value)` : ''))) ok = false;
            if (ok) {
              o.values = c.values.slice();
              const real = o.values.filter((v) => v !== null);
              if (real.length === 0) warnings.push(`${at} has no values at all`);
              else if (real.every((v) => v === real[0])) warnings.push(`${at} has the same value for every point that has one`);
            }
          } else if (o.type === 'category') {
            const used = new Set();
            if (!each(c.values, `${at} values`, (v) => { if (v === null) return ''; const p = textProblem(v, 'the value'); if (!p) used.add(v); return p ? `${p} (use null for no value)` : ''; })) ok = false;
            let cats = null;
            if (!missing(c.categories)) {
              if (!Array.isArray(c.categories) || c.categories.length === 0) { add(`${at}: "categories" must be a non-empty list of texts`); ok = false; }
              else if (c.categories.length > LIMITS.categories) { add(`${at}: more than ${LIMITS.categories} categories`); ok = false; }
              else {
                const names2 = new Set();
                for (let i = 0; i < c.categories.length; i++) {
                  const p = textProblem(c.categories[i], `${at}: categories[${i}]`);
                  if (p) { add(p); ok = false; } else if (names2.has(c.categories[i])) { add(`${at}: category "${c.categories[i]}" is listed twice`); ok = false; } else names2.add(c.categories[i]);
                }
                if (ok) {
                  for (const u of used) if (!names2.has(u)) { add(`${at}: a value "${u.length > 40 ? `${u.slice(0, 40)}...` : u}" is not in "categories"`); ok = false; break; }
                  cats = c.categories.slice();
                }
              }
            } else if (ok) {
              if (used.size > LIMITS.categories) { add(`${at}: ${used.size} different values is more than ${LIMITS.categories}; give a number column or fewer categories`); ok = false; }
              else cats = [...used].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
            }
            if (ok) {
              o.values = c.values.slice();
              o.categories = cats;
              if (used.size === 0) warnings.push(`${at} has no values at all`);
              else if (used.size === 1) warnings.push(`${at} has only one category in use`);
            }
          }
          if (ok) out.columns[name] = o;
        }
      }
    }
  }

  if (!missing(doc.marks)) {
    if (!isObj(doc.marks)) add('"marks" must be an object');
    else {
      const names = Object.keys(doc.marks);
      if (names.length > LIMITS.marks) add(`more than ${LIMITS.marks} marks (${names.length})`);
      else {
        for (const name of names) {
          const at = `mark "${name.length > 40 ? `${name.slice(0, 40)}...` : name}"`;
          if (!NAME.test(name) || RESERVED.has(name)) { add(`${at}: a name starts with a letter and holds only letters, digits and _ . : - (up to 60), and is not a reserved word`); continue; }
          const m = doc.marks[name];
          if (!isObj(m)) { add(`${at}: not an object`); continue; }
          for (const k of Object.keys(m)) if (!MARK_KEYS.includes(k)) add(`${at}: unknown field "${k}"`);
          const o = { label: null, ids: [] };
          let ok = true;
          if (!missing(m.label)) { const p = textProblem(m.label, `${at}: label`, { allowEdges: true }); if (p) { add(p); ok = false; } else o.label = m.label; }
          if (!Array.isArray(m.ids)) { add(`${at}: "ids" must be a list`); continue; }
          if (m.ids.length > n) { add(`${at}: ${m.ids.length} ids for ${n} points`); continue; }
          const inMark = new Set();
          if (!each(m.ids, `${at} ids`, (v) => {
            if (typeof v !== 'string') return `must be text, not ${SHOWN(v)}`;
            if (!seen.has(v)) return `"${v.length > 40 ? `${v.slice(0, 40)}...` : v}" is not a point of the map`;
            if (inMark.has(v)) return `"${v.length > 40 ? `${v.slice(0, 40)}...` : v}" is given twice`;
            inMark.add(v);
            return '';
          })) ok = false;
          if (ok) { o.ids = m.ids.slice(); if (o.ids.length === 0) warnings.push(`${at} marks no point`); out.marks[name] = o; }
        }
      }
    }
  }

  if (!missing(doc.reference)) {
    const ref = checkReference(doc.reference, n, add, each, warnings);
    if (ref) out.reference = ref;
  }
  return done(out);
}

/** The "reference" of a document: the original space. Returns a clean copy, or null after reporting what is wrong through `add`. */
function checkReference(r, n, add, each, warnings) {
  if (!isObj(r)) { add('"reference" must be an object'); return null; }
  for (const k of Object.keys(r)) if (!REF_KEYS.includes(k)) add(`reference: unknown field "${k}"`);
  const o = { label: null, metric: null, scale: null, features: null, bits: null, width: null };
  let ok = true;
  if (!missing(r.label)) { const p = textProblem(r.label, 'reference: label', { allowEdges: true }); if (p) { add(p); ok = false; } else o.label = r.label; }
  const hasF = !missing(r.features), hasB = !missing(r.bits);
  if (hasF === hasB) { add('reference: give either "features" (a row of numbers for each point) or "bits" (the positions of the bits that are on), not both and not neither'); return null; }

  if (hasF) {
    if (r.metric !== 'euclidean' && r.metric !== 'manhattan' && r.metric !== 'cosine') {
      add(`reference: for "features" the "metric" must be one of ${DENSE_METRICS.map((m) => `"${m}"`).join(', ')}, not ${SHOWN(r.metric)}${r.metric === 'tanimoto' ? ' (Tanimoto belongs to "bits")' : ''}`);
      ok = false;
    } else o.metric = r.metric;
    if (!missing(r.width)) { add('reference: "width" belongs to "bits"'); ok = false; }
    const scale = missing(r.scale) ? 'none' : r.scale;
    if (scale !== 'none' && scale !== 'standardize') { add(`reference: "scale" must be "none" or "standardize", not ${SHOWN(r.scale)}`); ok = false; }
    else if (o.metric === 'cosine' && scale !== 'none') { add('reference: the cosine distance is taken on the rows as given, so "scale" must be "none"'); ok = false; }
    else o.scale = scale;
    if (!Array.isArray(r.features)) { add('reference: "features" must be a list with one row of numbers for each point'); return null; }
    if (r.features.length !== n) { add(`reference: "features" has ${r.features.length} rows and "ids" has ${n}; one row for each point is needed`); return null; }
    const first = r.features[0];
    if (!Array.isArray(first) || first.length === 0) { add('reference.features[0] must be a non-empty list of numbers'); return null; }
    const d = first.length;
    if (d > LIMITS.features) { add(`reference: more than ${LIMITS.features} numbers for each point (${d})`); return null; }
    if (d * n > LIMITS.referenceCells) { add(`reference: ${n} points of ${d} numbers are more than ${LIMITS.referenceCells} values in all`); return null; }
    const cosine = o.metric === 'cosine';
    const rowsOk = each(r.features, 'reference.features', (row) => {
      if (!Array.isArray(row)) return `must be a list of numbers, not ${SHOWN(row)}`;
      if (row.length !== d) return `has ${row.length} numbers and the first row has ${d}`;
      let s = 0;
      for (let j = 0; j < d; j++) {
        const v = row[j];
        const p = numberProblem(v, `number ${j}`);
        if (p) return `${p} (every point needs every number)`;
        s += v * v;
      }
      if (cosine && !(s > 0)) return 'is all zeros (or too small to tell from zero), and the cosine distance is not defined for it';
      return '';
    });
    if (!ok || !rowsOk) return null;
    const same = new Array(d).fill(true);
    for (let i = 1; i < n; i++) { const row = r.features[i]; for (let j = 0; j < d; j++) if (row[j] !== first[j]) same[j] = false; }
    const constant = same.filter(Boolean).length;
    if (constant === d) warnings.push('reference: every point has the same numbers, so every distance is zero');
    else if (constant) warnings.push(`reference: ${constant} of the ${d} numbers are the same for every point and tell the points apart in nothing`);
    o.features = r.features.map((row) => row.slice());
    return o;
  }

  // bits
  if (r.metric !== 'tanimoto') { add(`reference: for "bits" the "metric" must be "tanimoto", not ${SHOWN(r.metric)}`); ok = false; } else o.metric = r.metric;
  if (!missing(r.scale)) { add('reference: "scale" belongs to "features"'); ok = false; }
  if (!Number.isInteger(r.width) || r.width < 1 || r.width > LIMITS.bitWidth) { add(`reference: "width" must be a whole number from 1 to ${LIMITS.bitWidth}, not ${SHOWN(r.width)}`); ok = false; } else o.width = r.width;
  if (!Array.isArray(r.bits)) { add('reference: "bits" must be a list with one list of bit positions for each point'); return null; }
  if (r.bits.length !== n) { add(`reference: "bits" has ${r.bits.length} rows and "ids" has ${n}; one row for each point is needed`); return null; }
  let total = 0, empty = 0;
  const rowsOk = each(r.bits, 'reference.bits', (row) => {
    if (!Array.isArray(row)) return `must be a list of bit positions, not ${SHOWN(row)}`;
    if (o.width !== null && row.length > o.width) return `has ${row.length} bits and the width is ${o.width}`;
    total += row.length;
    if (total > LIMITS.bits) return `makes more than ${LIMITS.bits} bits in all`;
    if (row.length === 0) empty++;
    let last = -1;
    for (let j = 0; j < row.length; j++) {
      const v = row[j];
      if (!Number.isInteger(v)) return `has ${SHOWN(v)} where a whole number is needed`;
      if (v < 0 || (o.width !== null && v >= o.width)) return `has the position ${v}, outside 0 to ${o.width === null ? '(width)' : o.width - 1}`;
      if (v <= last) return `has the position ${v} after ${last}; the positions must be in ascending order and without repeats`;
      last = v;
    }
    return '';
  });
  if (!ok || !rowsOk) return null;
  if (total === 0) warnings.push('reference: no point has a bit on, so every distance is zero');
  else if (empty) warnings.push(`reference: ${empty} ${empty === 1 ? 'point has' : 'points have'} no bit on; ${empty === 1 ? 'it is' : 'they are'} at distance 1 from every point that has one${empty === 1 ? '' : ' and 0 from each other'}`);
  o.bits = r.bits.map((row) => row.slice());
  return o;
}

// ---- the compiled atlas --------------------------------------------------------------------------------------------

/**
 * Typed arrays for a validated document: { n, ids, x, y, columns: [...], marks: [...], extent, col(name), index(id) }.
 * A numeric column holds NaN where a point has no value; a category column holds its code, -1 for no value.
 */
export function buildAtlas(doc) {
  const n = doc.ids.length;
  const x = Float64Array.from(doc.x), y = Float64Array.from(doc.y);
  let xl = Infinity, xh = -Infinity, yl = Infinity, yh = -Infinity;
  for (let i = 0; i < n; i++) {
    if (x[i] < xl) xl = x[i];
    if (x[i] > xh) xh = x[i];
    if (y[i] < yl) yl = y[i];
    if (y[i] > yh) yh = y[i];
  }
  const idIndex = new Map();
  doc.ids.forEach((id, i) => idIndex.set(id, i));
  const columns = Object.keys(doc.columns).map((name) => {
    const c = doc.columns[name];
    const base = { name, type: c.type, label: c.label ?? name, unit: c.unit };
    if (c.type === 'number') return { ...base, values: Float64Array.from(c.values, (v) => (v === null ? NaN : v)), categories: null };
    const code = new Map(c.categories.map((k, i) => [k, i]));
    return { ...base, codes: Int32Array.from(c.values, (v) => (v === null ? -1 : code.get(v))), categories: c.categories };
  });
  const byName = new Map(columns.map((c) => [c.name, c]));
  const marks = Object.keys(doc.marks).map((name) => ({ name, label: doc.marks[name].label ?? name, indices: Int32Array.from(doc.marks[name].ids, (id) => idIndex.get(id)).sort() }));
  return {
    n, ids: doc.ids, x, y, columns, marks, title: doc.title, axes: doc.axes,
    reference: doc.reference ? buildReference(doc.reference, n) : null,
    extent: { x: [xl, xh], y: [yl, yh] },
    col: (name) => byName.get(name) || null,
    index: (id) => (idIndex.has(id) ? idIndex.get(id) : -1),
  };
}

/**
 * The same atlas with more numeric columns, computed from it (the per-point results of the map check). Each is
 * { name, label, unit, values: Float64Array of n, NaN for no value }. A name the file already uses is refused.
 */
export function withColumns(atlas, extra) {
  const columns = atlas.columns.slice();
  for (const c of extra) {
    if (atlas.col(c.name) || columns.some((k) => k.name === c.name)) throw new RangeError(`the file already has a column "${c.name}"`);
    if (!(c.values instanceof Float64Array) || c.values.length !== atlas.n) throw new RangeError(`the column "${c.name}" needs one value for each of the ${atlas.n} points`);
    columns.push({ name: c.name, type: 'number', label: c.label ?? c.name, unit: c.unit ?? null, values: c.values, categories: null });
  }
  const byName = new Map(columns.map((c) => [c.name, c]));
  return { ...atlas, columns, col: (name) => byName.get(name) || null };
}

// ---- statistics ----------------------------------------------------------------------------------------------------

/** The q-quantile (0 to 1) of an ascending list, by linear interpolation between the two nearest values. */
export function quantile(sorted, q) {
  const n = sorted.length;
  if (n === 0) return null;
  const pos = (n - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Summary of a numeric column over `indices` (all points when null): { n, missing, mean, min, q1, median, q3, max }. */
export function numberStats(col, indices = null) {
  const vals = [];
  let miss = 0;
  const take = (i) => { const v = col.values[i]; if (Number.isNaN(v)) miss++; else vals.push(v); };
  if (indices === null) for (let i = 0; i < col.values.length; i++) take(i); else for (const i of indices) take(i);
  const s = Float64Array.from(vals).sort();
  const n = s.length;
  if (n === 0) return { n: 0, missing: miss, mean: null, min: null, q1: null, median: null, q3: null, max: null };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += s[i];
  return { n, missing: miss, mean: sum / n, min: s[0], q1: quantile(s, 0.25), median: quantile(s, 0.5), q3: quantile(s, 0.75), max: s[n - 1] };
}

/** Counts of a category column over `indices` (all points when null): { n, missing, counts: [{ category, n, share }] }, share of those that have a value. */
export function categoryStats(col, indices = null) {
  const counts = new Array(col.categories.length).fill(0);
  let miss = 0, n = 0;
  const take = (i) => { const c = col.codes[i]; if (c < 0) miss++; else { counts[c]++; n++; } };
  if (indices === null) for (let i = 0; i < col.codes.length; i++) take(i); else for (const i of indices) take(i);
  return { n, missing: miss, counts: col.categories.map((category, k) => ({ category, n: counts[k], share: n ? counts[k] / n : null })) };
}

/** The same summary for either kind of column. */
export const columnStats = (col, indices = null) => (col.type === 'number' ? numberStats(col, indices) : categoryStats(col, indices));

// ---- filters -------------------------------------------------------------------------------------------------------

/**
 * Check a filter and return it in a fixed form, or throw a RangeError that names the problem.
 *   { numbers?: { column: { min?, max?, missing? } }, categories?: { column: { values: [text], missing? } } }
 * A point passes a numeric filter when its value is from min to max, ends included; a point without a value passes only when
 * `missing` is true. A category filter lists the categories that pass.
 */
export function checkFilters(atlas, spec = {}) {
  if (!isObj(spec)) throw new RangeError('a filter must be an object');
  for (const k of Object.keys(spec)) if (k !== 'numbers' && k !== 'categories') throw new RangeError(`unknown filter field "${k}"`);
  for (const k of ['numbers', 'categories']) if (!missing(spec[k]) && !isObj(spec[k])) throw new RangeError(`"${k}" in a filter must be an object`);
  const out = { numbers: Object.create(null), categories: Object.create(null) };
  for (const [name, f] of Object.entries(spec.numbers ?? {})) {
    const col = atlas.col(name);
    if (!col || col.type !== 'number') throw new RangeError(`"${name}" is not a number column`);
    if (!isObj(f)) throw new RangeError(`the filter on "${name}" must be an object`);
    for (const k of Object.keys(f)) if (!['min', 'max', 'missing'].includes(k)) throw new RangeError(`unknown field "${k}" in the filter on "${name}"`);
    for (const k of ['min', 'max']) if (!missing(f[k]) && !finite(f[k])) throw new RangeError(`${k} in the filter on "${name}" must be a finite number`);
    if (!missing(f.missing) && typeof f.missing !== 'boolean') throw new RangeError(`missing in the filter on "${name}" must be true or false`);
    const lo = missing(f.min) ? -Infinity : f.min, hi = missing(f.max) ? Infinity : f.max;
    if (lo > hi) throw new RangeError(`the filter on "${name}" has min above max`);
    out.numbers[name] = { min: lo === -Infinity ? null : lo, max: hi === Infinity ? null : hi, missing: f.missing === true };
  }
  for (const [name, f] of Object.entries(spec.categories ?? {})) {
    const col = atlas.col(name);
    if (!col || col.type !== 'category') throw new RangeError(`"${name}" is not a category column`);
    if (!isObj(f)) throw new RangeError(`the filter on "${name}" must be an object`);
    for (const k of Object.keys(f)) if (!['values', 'missing'].includes(k)) throw new RangeError(`unknown field "${k}" in the filter on "${name}"`);
    if (!Array.isArray(f.values)) throw new RangeError(`values in the filter on "${name}" must be a list`);
    for (const v of f.values) if (!col.categories.includes(v)) throw new RangeError(`"${name}" has no category ${SHOWN(v)}`);
    if (!missing(f.missing) && typeof f.missing !== 'boolean') throw new RangeError(`missing in the filter on "${name}" must be true or false`);
    out.categories[name] = { values: [...new Set(f.values)], missing: f.missing === true };
  }
  return out;
}

/** The points that pass every filter: { mask, count } with mask a Uint8Array of 1 and 0. */
export function applyFilters(atlas, filters) {
  const f = checkFilters(atlas, filters);
  const mask = new Uint8Array(atlas.n).fill(1);
  for (const [name, r] of Object.entries(f.numbers)) {
    const v = atlas.col(name).values;
    const lo = r.min === null ? -Infinity : r.min, hi = r.max === null ? Infinity : r.max;
    for (let i = 0; i < atlas.n; i++) {
      if (!mask[i]) continue;
      mask[i] = Number.isNaN(v[i]) ? (r.missing ? 1 : 0) : v[i] >= lo && v[i] <= hi ? 1 : 0;
    }
  }
  for (const [name, r] of Object.entries(f.categories)) {
    const col = atlas.col(name);
    const allowed = new Uint8Array(col.categories.length);
    for (const v of r.values) allowed[col.categories.indexOf(v)] = 1;
    for (let i = 0; i < atlas.n; i++) {
      if (!mask[i]) continue;
      const c = col.codes[i];
      mask[i] = c < 0 ? (r.missing ? 1 : 0) : allowed[c];
    }
  }
  let count = 0;
  for (let i = 0; i < atlas.n; i++) count += mask[i];
  return { mask, count };
}

// ---- colour --------------------------------------------------------------------------------------------------------

/**
 * Which colour slot each point takes when coloured by a column. A numeric column is cut into BINS equal steps between its
 * smallest and largest value, or, with `robust`, between its 2nd and 98th percentile (values beyond are put in the end steps
 * and counted in `clipped`). A category column gives its first SLOTS categories a slot each and the rest one shared slot.
 * Returns { kind, name, slot (Uint8Array, MISSING for no value), domain, clipped, categories, other } ; kind 'none' has no slot.
 */
export function colorSpec(atlas, name, { robust = false } = {}) {
  if (name === null || name === undefined) return { kind: 'none', name: null };
  const col = atlas.col(name);
  if (!col) throw new RangeError(`there is no column "${name}"`);
  const slot = new Uint8Array(atlas.n).fill(MISSING);
  if (col.type === 'category') {
    for (let i = 0; i < atlas.n; i++) { const c = col.codes[i]; if (c >= 0) slot[i] = Math.min(c, SLOTS); }
    return { kind: 'category', name, slot, categories: col.categories, other: Math.max(0, col.categories.length - SLOTS) };
  }
  const s = Float64Array.from(col.values.filter((v) => !Number.isNaN(v))).sort();
  if (s.length === 0) return { kind: 'number', name, slot, domain: null, clipped: { low: 0, high: 0 } };
  let lo = s[0], hi = s[s.length - 1];
  if (robust) { const a = quantile(s, 0.02), b = quantile(s, 0.98); if (b > a) { lo = a; hi = b; } }
  let low = 0, high = 0;
  for (let i = 0; i < atlas.n; i++) {
    const v = col.values[i];
    if (Number.isNaN(v)) continue;
    if (v < lo) low++;
    if (v > hi) high++;
    slot[i] = hi > lo ? Math.max(0, Math.min(BINS - 1, Math.floor(((v - lo) / (hi - lo)) * BINS))) : 0;
  }
  return { kind: 'number', name, slot, domain: [lo, hi], clipped: { low, high } };
}

// ---- nearest points and lasso --------------------------------------------------------------------------------------

/** A uniform grid over the points, for nearest-point searches. */
export function buildGrid(atlas, perCell = 8) {
  const cells = Math.max(1, Math.ceil(Math.sqrt(atlas.n / perCell)));
  const [xl, xh] = atlas.extent.x, [yl, yh] = atlas.extent.y;
  const cw = (xh - xl) / cells || 1, ch = (yh - yl) / cells || 1;
  const cell = new Int32Array(atlas.n);
  const start = new Int32Array(cells * cells + 1);
  for (let i = 0; i < atlas.n; i++) {
    const gx = Math.max(0, Math.min(cells - 1, Math.floor((atlas.x[i] - xl) / cw)));
    const gy = Math.max(0, Math.min(cells - 1, Math.floor((atlas.y[i] - yl) / ch)));
    cell[i] = gy * cells + gx;
    start[cell[i] + 1]++;
  }
  for (let c = 0; c < cells * cells; c++) start[c + 1] += start[c];
  const fill = start.slice(0, cells * cells), items = new Int32Array(atlas.n);
  for (let i = 0; i < atlas.n; i++) items[fill[cell[i]]++] = i;
  return { cells, xl, yl, cw, ch, start, items };
}

/**
 * The k points nearest to (px, py) among those where mask is 1 (all when null), nearest first, ties by index, as
 * [{ index, distance }]. `maxDistance` drops points farther than that. Distances are in the units of the map.
 */
export function nearestK(atlas, grid, px, py, k = 1, mask = null, maxDistance = Infinity) {
  if (!finite(px) || !finite(py)) throw new RangeError('the position must be two finite numbers');
  if (!Number.isInteger(k) || k < 1) throw new RangeError('k must be a whole number from 1');
  const { cells, xl, yl, cw, ch, start, items } = grid;
  const gx = Math.max(0, Math.min(cells - 1, Math.floor((px - xl) / cw)));
  const gy = Math.max(0, Math.min(cells - 1, Math.floor((py - yl) / ch)));
  const best = []; // ascending by (d2, index), at most k long
  const consider = (i) => {
    if (mask !== null && !mask[i]) return;
    const dx = atlas.x[i] - px, dy = atlas.y[i] - py, d2 = dx * dx + dy * dy;
    if (best.length === k) { const w = best[k - 1]; if (d2 > w.d2 || (d2 === w.d2 && i > w.index)) return; }
    let at = best.length;
    while (at > 0 && (best[at - 1].d2 > d2 || (best[at - 1].d2 === d2 && best[at - 1].index > i))) at--;
    best.splice(at, 0, { index: i, d2 });
    if (best.length > k) best.pop();
  };
  const scan = (cx, cy) => {
    if (cx < 0 || cy < 0 || cx >= cells || cy >= cells) return;
    const c = cy * cells + cx;
    for (let p = start[c]; p < start[c + 1]; p++) consider(items[p]);
  };
  for (let r = 0; r <= cells; r++) {
    if (r === 0) scan(gx, gy);
    else {
      for (let cx = gx - r; cx <= gx + r; cx++) { scan(cx, gy - r); scan(cx, gy + r); }
      for (let cy = gy - r + 1; cy <= gy + r - 1; cy++) { scan(gx - r, cy); scan(gx + r, cy); }
    }
    // Everything not yet scanned lies outside the square of cells [gx-r, gx+r] x [gy-r, gy+r].
    const bound = Math.min(px - (xl + (gx - r) * cw), xl + (gx + r + 1) * cw - px, py - (yl + (gy - r) * ch), yl + (gy + r + 1) * ch - py);
    if (best.length === k && Math.sqrt(best[k - 1].d2) <= bound) break;
    if (bound > maxDistance) break;
    if (gx - r <= 0 && gy - r <= 0 && gx + r >= cells - 1 && gy + r >= cells - 1) break;
  }
  return best.map((b) => ({ index: b.index, distance: Math.sqrt(b.d2) })).filter((b) => b.distance <= maxDistance);
}

/** Is the point inside the polygon? `poly` is [x0, y0, x1, y1, ...]; a point exactly on an edge may count either way. */
export function pointInPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The points inside a polygon, among those where mask is 1 (all when null), as an ascending Int32Array of indices. */
export function selectPolygon(atlas, poly, mask = null) {
  if (!Array.isArray(poly) || poly.length < 6 || poly.length % 2 !== 0 || !poly.every(finite)) throw new RangeError('a lasso needs at least three corners, given as a list [x0, y0, x1, y1, ...] of finite numbers');
  let xl = Infinity, xh = -Infinity, yl = Infinity, yh = -Infinity;
  for (let i = 0; i < poly.length; i += 2) { xl = Math.min(xl, poly[i]); xh = Math.max(xh, poly[i]); yl = Math.min(yl, poly[i + 1]); yh = Math.max(yh, poly[i + 1]); }
  const out = [];
  for (let i = 0; i < atlas.n; i++) {
    if (mask !== null && !mask[i]) continue;
    const px = atlas.x[i], py = atlas.y[i];
    if (px < xl || px > xh || py < yl || py > yh) continue;
    if (pointInPolygon(px, py, poly)) out.push(i);
  }
  return Int32Array.from(out);
}

/** Combine a selection with new points: mode 'replace', 'add', 'remove' or 'toggle'. Both lists ascending; the result is ascending and without repeats. */
export function mergeSelection(current, incoming, mode) {
  if (!['replace', 'add', 'remove', 'toggle'].includes(mode)) throw new RangeError(`unknown selection mode ${SHOWN(mode)}`);
  const cur = new Set(current), inc = new Set(incoming);
  let out;
  if (mode === 'replace') out = inc;
  else if (mode === 'add') out = new Set([...cur, ...inc]);
  else if (mode === 'remove') out = new Set([...cur].filter((i) => !inc.has(i)));
  else out = new Set([...[...cur].filter((i) => !inc.has(i)), ...[...inc].filter((i) => !cur.has(i))]);
  return Int32Array.from(out).sort();
}

/**
 * The point to move to from point `from` in the direction (dx, dy): the nearest of the 60 nearest points (among those where
 * mask is 1) that lies within 60 degrees of that direction. Returns its index, or -1 when there is none. For the keyboard.
 */
export function hop(atlas, grid, from, dx, dy, mask = null) {
  const len = Math.hypot(dx, dy);
  if (!(len > 0) || from < 0 || from >= atlas.n) throw new RangeError('hop needs a point of the map and a direction that is not zero');
  const ux = dx / len, uy = dy / len;
  const px = atlas.x[from], py = atlas.y[from];
  for (const c of nearestK(atlas, grid, px, py, 61, mask)) {
    if (c.index === from || c.distance === 0) continue;
    const cos = ((atlas.x[c.index] - px) * ux + (atlas.y[c.index] - py) * uy) / c.distance;
    if (cos >= 0.5) return c.index;
  }
  return -1;
}

// ---- the selection -------------------------------------------------------------------------------------------------

const ALL = new WeakMap();
/** Summaries of every column over all points, worked out once for each atlas. */
export function allStats(atlas) {
  if (!ALL.has(atlas)) ALL.set(atlas, atlas.columns.map((c) => columnStats(c)));
  return ALL.get(atlas);
}

/** What a set of points looks like: { n, centroid: [x, y] | null, columns: [{ name, label, unit, type, selection, all }] }. The centroid is on the map, nothing more. */
export function summarizeSelection(atlas, indices) {
  const n = indices.length;
  let sx = 0, sy = 0;
  for (const i of indices) { sx += atlas.x[i]; sy += atlas.y[i]; }
  const all = allStats(atlas);
  return {
    n, centroid: n ? [sx / n, sy / n] : null,
    columns: atlas.columns.map((c, k) => ({ name: c.name, label: c.label, unit: c.unit, type: c.type, selection: columnStats(c, indices), all: all[k] })),
  };
}

// ---- the view ------------------------------------------------------------------------------------------------------

/** The view that shows the whole extent in a w x h box with `pad` pixels around it, one scale for both axes: { cx, cy, scale }. */
export function fitView(extent, w, h, pad = 24) {
  const dx = extent.x[1] - extent.x[0], dy = extent.y[1] - extent.y[0];
  const sx = dx > 0 ? (w - 2 * pad) / dx : Infinity, sy = dy > 0 ? (h - 2 * pad) / dy : Infinity;
  let scale = Math.min(sx, sy);
  if (!finite(scale) || scale <= 0) scale = 1;
  return { cx: (extent.x[0] + extent.x[1]) / 2, cy: (extent.y[0] + extent.y[1]) / 2, scale };
}
/** Screen position (y down) of a map position, and back. */
export const toScreen = (view, w, h, x, y) => [w / 2 + (x - view.cx) * view.scale, h / 2 - (y - view.cy) * view.scale];
export const toMap = (view, w, h, sx, sy) => [view.cx + (sx - w / 2) / view.scale, view.cy - (sy - h / 2) / view.scale];
/** Zoom by `factor` keeping the map position under the screen point (sx, sy) where it is; the scale stays between `min` and `max`. */
export function zoomAt(view, factor, sx, sy, w, h, { min = 0, max = Infinity } = {}) {
  if (!finite(factor) || factor <= 0) throw new RangeError('the zoom factor must be a positive number');
  const scale = Math.max(min, Math.min(max, view.scale * factor));
  const [mx, my] = toMap(view, w, h, sx, sy);
  return { cx: mx - (sx - w / 2) / scale, cy: my + (sy - h / 2) / scale, scale };
}
/** Move the view so that the map follows a pointer that moved by (dx, dy) screen pixels. */
export const panView = (view, dx, dy) => ({ cx: view.cx - dx / view.scale, cy: view.cy + dy / view.scale, scale: view.scale });

// ---- text ----------------------------------------------------------------------------------------------------------

const fmt = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? 'n/a' : String(Number(v.toPrecision(d))));
export { fmt as formatNumber };

/** One sentence that says what the map shows, for its text alternative. */
export function describeMap({ atlas, colorBy, visible, selected, marksShown }) {
  const col = colorBy ? atlas.col(colorBy) : null;
  let s = `Map of ${atlas.n} points`;
  if (col) s += `, coloured by ${col.label}${col.unit ? ` (${col.unit})` : ''}`;
  s += '.';
  if (visible !== atlas.n) s += ` ${visible} of them pass the filters.`;
  if (selected) s += ` ${selected} selected.`;
  if (marksShown && marksShown.length) s += ` Marked: ${marksShown.join(', ')}.`;
  return s;
}

// ---- the record ----------------------------------------------------------------------------------------------------

// Keys sorted at every level, so the same content always gives the same text.
function canonical(x) {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`;
  return JSON.stringify(x);
}

/**
 * The record of what is shown: a SHA-256 of the validated document as canonical JSON, the counts, and a SHA-256 of the rules
 * the page follows. Deterministic on purpose (no date, no machine). Throws a RangeError with the first problem when the
 * document is not valid.
 */
export function provenance(doc) {
  const v = validateAtlas(doc);
  if (!v.ok) throw new RangeError(`the document cannot be summarised: ${v.errors[0]}`);
  const rules = {
    position: 'x and y are taken as given; nothing is embedded or fitted here',
    scale: 'one scale for both axes; the fitted view shows the whole extent',
    colour: `a numeric column is cut into ${BINS} equal steps between its smallest and largest value, or between its 2nd and 98th percentile when robust; a category column gives its first ${SLOTS} categories a colour each and the rest one shared colour`,
    filter: 'a numeric filter keeps min <= value <= max, and keeps a point without a value only when missing is true; a category filter keeps the listed categories',
    quantile: 'linear interpolation between the two nearest ranks',
    nearest: 'distance on the map (plane Euclidean), ties by position in the file',
    lasso: 'a point is inside when a ray from it crosses the polygon an odd number of times',
    reference: 'the original space is a row of numbers for each point (Euclidean, Manhattan or cosine distance, the numbers optionally scaled to mean 0 and standard deviation 1 over all points) or the positions of the bits that are on (distance 1 minus the Tanimoto similarity, two points without a bit on being at distance 0)',
    check: 'for each point checked, its k nearest points in the original space and on the map, each ordered by distance and then by position in the file; overlap is the share of the k nearest in the original space that are also among the k nearest on the map; trustworthiness and continuity are the measures of Venna and Kaski, each point contributing its own share; the rank correlation is Spearman over pairs of points with the mean rank for ties; a sample of points or pairs is drawn with a seeded generator and said to be a sample',
    limits: LIMITS,
  };
  const d = v.doc;
  const counts = { points: d.ids.length, columns: Object.keys(d.columns).length, marks: Object.keys(d.marks).length, marked: Object.values(d.marks).reduce((s, m) => s + m.ids.length, 0) };
  if (d.reference) counts.reference = { kind: d.reference.bits ? 'bits' : 'features', metric: d.reference.metric, size: d.reference.bits ? d.reference.width : d.reference.features[0].length };
  return { tool: 'chemspace-atlas', version: VERSION, inputSha256: sha256(canonical(d)), counts, rules, rulesSha256: sha256(canonical(rules)) };
}

// ---- reading a table -----------------------------------------------------------------------------------------------

/**
 * Read CSV text into a list of rows of text. Quoted fields, doubled quotes inside them, CRLF and a leading byte-order mark
 * are handled. A quote that is never closed, a row of the wrong length or text beyond LIMITS.csvChars throws a RangeError.
 */
export function parseCsv(text) {
  if (typeof text !== 'string') throw new RangeError('the CSV must be given as text');
  if (text.length > LIMITS.csvChars) throw new RangeError(`the CSV is longer than ${LIMITS.csvChars} characters`);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], field = '', quoted = false, started = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (closed && ch !== ',' && ch !== '\n' && ch !== '\r') throw new RangeError('the CSV has text after the closing quote of a field');
    closed = false;
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; } } else field += ch;
    } else if (ch === '"' && field === '' && !started) { quoted = true; started = true; }
    else if (ch === ',') { row.push(field); field = ''; started = false; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = ''; started = false;
      if (!(row.length === 1 && row[0] === '')) rows.push(row);
      row = [];
    } else { field += ch; started = true; }
  }
  if (quoted) throw new RangeError('the CSV has a quoted field that is never closed');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  if (!rows.length) throw new RangeError('the CSV is empty');
  const width = rows[0].length;
  rows.forEach((r, i) => { if (r.length !== width) throw new RangeError(`CSV line ${i + 1} has ${r.length} fields, the header has ${width}`); });
  return rows;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const cellNumber = (v, what, where) => {
  if (!NUMBER.test(v.trim())) throw new RangeError(`${where}: ${what} "${v.length > 30 ? `${v.slice(0, 30)}...` : v}" is not a number`);
  return Number(v);
};

/**
 * A document from a CSV table, with the columns named in `spec`:
 *   { id, x, y, title?, axes?, numbers?: [{ column, name?, label?, unit? }], categories?: [{ column, name?, label?, categories? }],
 *     marks?: [{ column, equals, name?, label? }],
 *     reference?: { features: [column, ...], metric, scale?, label? } | { bits: column, form?: 'positions' | 'string', width?, label? } }
 * `id`, `x`, `y` and the other entries name columns of the table; an empty cell is no value. A mark takes the rows whose cell
 * equals `equals` exactly. The original space is read from numbers (a column for each, none of them empty) or from one column
 * of fingerprints: the positions of the bits that are on, separated by spaces (the default), or a text of 0 and 1 of the same
 * length in every row. Returns a document ready for validateAtlas (which does the checking of the values themselves).
 */
export function atlasFromCsv(text, spec) {
  if (!isObj(spec)) throw new RangeError('the table description must be an object');
  const rows = parseCsv(text);
  const head = rows[0].map((h) => h.trim());
  const seen = new Set();
  head.forEach((h) => { if (seen.has(h)) throw new RangeError(`the CSV has the column "${h}" twice`); seen.add(h); });
  const at = (column, what) => {
    if (typeof column !== 'string') throw new RangeError(`${what}: the column name must be text`);
    const i = head.indexOf(column);
    if (i < 0) throw new RangeError(`the CSV has no column "${column}" (${what})`);
    return i;
  };
  const body = rows.slice(1);
  const doc = { ids: [], x: [], y: [] };
  if (spec.title !== undefined) doc.title = spec.title;
  if (spec.axes !== undefined) doc.axes = spec.axes;
  const iId = at(spec.id, 'id'), iX = at(spec.x, 'x'), iY = at(spec.y, 'y');
  body.forEach((r, k) => {
    const where = `CSV line ${k + 2}`;
    doc.ids.push(r[iId]);
    doc.x.push(cellNumber(r[iX], spec.x, where));
    doc.y.push(cellNumber(r[iY], spec.y, where));
  });
  const columns = Object.create(null), marks = Object.create(null);
  for (const c of spec.numbers ?? []) {
    const i = at(c.column, 'number column'), name = c.name ?? c.column;
    if (name in columns) throw new RangeError(`the column name "${name}" is used twice`);
    columns[name] = { type: 'number', values: body.map((r, k) => (r[i].trim() === '' ? null : cellNumber(r[i], c.column, `CSV line ${k + 2}`))) };
    if (c.label !== undefined) columns[name].label = c.label;
    if (c.unit !== undefined) columns[name].unit = c.unit;
  }
  for (const c of spec.categories ?? []) {
    const i = at(c.column, 'category column'), name = c.name ?? c.column;
    if (name in columns) throw new RangeError(`the column name "${name}" is used twice`);
    columns[name] = { type: 'category', values: body.map((r) => (r[i] === '' ? null : r[i])) };
    if (c.label !== undefined) columns[name].label = c.label;
    if (c.categories !== undefined) columns[name].categories = c.categories;
  }
  for (const m of spec.marks ?? []) {
    const i = at(m.column, 'mark column'), name = m.name ?? m.column;
    if (name in marks) throw new RangeError(`the mark name "${name}" is used twice`);
    marks[name] = { ids: body.filter((r) => r[i] === m.equals).map((r) => r[iId]) };
    if (m.label !== undefined) marks[name].label = m.label;
  }
  if (Object.keys(columns).length) doc.columns = columns;
  if (Object.keys(marks).length) doc.marks = marks;
  if (spec.reference !== undefined) doc.reference = csvReference(spec.reference, body, at);
  return doc;
}

const CSV_REF_KEYS = ['features', 'bits', 'form', 'width', 'metric', 'scale', 'label'];
function csvReference(r, body, at) {
  if (!isObj(r)) throw new RangeError('the description of the original space must be an object');
  for (const k of Object.keys(r)) if (!CSV_REF_KEYS.includes(k)) throw new RangeError(`the description of the original space has an unknown field "${k}"`);
  const out = {};
  if (r.label !== undefined) out.label = r.label;
  if ((r.features === undefined) === (r.bits === undefined)) throw new RangeError('the original space is given by "features" (the columns of its numbers) or by "bits" (the column of fingerprints), not both and not neither');
  if (r.features !== undefined) {
    if (!Array.isArray(r.features) || r.features.length === 0) throw new RangeError('"features" must be a non-empty list of column names');
    if (r.form !== undefined || r.width !== undefined) throw new RangeError('"form" and "width" belong to "bits"');
    const idx = r.features.map((c) => at(c, 'original space'));
    out.metric = r.metric;
    if (r.scale !== undefined) out.scale = r.scale;
    out.features = body.map((row, k) => idx.map((i, q) => {
      if (row[i].trim() === '') throw new RangeError(`CSV line ${k + 2}: "${r.features[q]}" is empty (every point needs every number of the original space)`);
      return cellNumber(row[i], r.features[q], `CSV line ${k + 2}`);
    }));
    return out;
  }
  if (r.scale !== undefined) throw new RangeError('"scale" belongs to "features"');
  const i = at(r.bits, 'fingerprints');
  const form = r.form ?? 'positions';
  if (form !== 'positions' && form !== 'string') throw new RangeError('"form" must be "positions" or "string"');
  out.metric = r.metric ?? 'tanimoto';
  if (form === 'positions') {
    if (r.width === undefined) throw new RangeError('fingerprints given as positions need a "width"');
    out.width = r.width;
    out.bits = body.map((row, k) => {
      const t = row[i].trim();
      if (t === '') return [];
      return t.split(/\s+/).map((v) => {
        if (!/^\d+$/.test(v)) throw new RangeError(`CSV line ${k + 2}: "${v.length > 30 ? `${v.slice(0, 30)}...` : v}" is not a bit position`);
        return Number(v);
      });
    });
    return out;
  }
  let width = null;
  out.bits = body.map((row, k) => {
    const t = row[i];
    if (!/^[01]+$/.test(t)) throw new RangeError(`CSV line ${k + 2}: a fingerprint given as a string holds only 0 and 1 and cannot be empty`);
    if (width === null) width = t.length; else if (t.length !== width) throw new RangeError(`CSV line ${k + 2}: the fingerprint has ${t.length} characters and the first has ${width}`);
    const on = [];
    for (let b = 0; b < t.length; b++) if (t[b] === '1') on.push(b);
    return on;
  });
  if (r.width !== undefined && r.width !== width) throw new RangeError(`"width" is ${r.width} and the fingerprints have ${width} characters`);
  out.width = width;
  return out;
}
