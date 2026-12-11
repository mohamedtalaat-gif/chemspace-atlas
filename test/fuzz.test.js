import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, BINS, SLOTS, MISSING, validateAtlas, buildAtlas, provenance, quantile, numberStats, categoryStats, applyFilters, colorSpec, buildGrid, nearestK, pointInPolygon, selectPolygon,
  mergeSelection, hop, fitView, toScreen, toMap, zoomAt, panView, parseCsv, atlasFromCsv, summarizeSelection,
} from '../src/core.js';

// Seeded, so a failure repeats. The seeds are fixed in the file; to explore, change them and run again.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ODD = [0, -0, 1e-300, -1e-300, 1e300, -1e300, Infinity, -Infinity, NaN, null, undefined, '2', 'abc', '', ' a ', 'a\nb', true, false, [], [1], {}, 5e-324, Number.MAX_SAFE_INTEGER, -1, 1e9, 1e9 + 1, '__proto__'];
const show = (x) => JSON.stringify(x, (k, v) => (v === undefined ? '<undefined>' : typeof v === 'number' && !Number.isFinite(v) ? String(v) : v));
const finite = (x) => typeof x === 'number' && Number.isFinite(x);

/** A document that is meant to be valid. Sizes, columns, gaps and marks come and go at random; coordinates repeat often, so ties occur. */
function validDoc(r, maxN = 80) {
  const n = 1 + Math.floor(r() * maxN);
  const grid = r() < 0.5;
  const ids = Array.from({ length: n }, (_, i) => `p${i}_${Math.floor(r() * 1000)}`);
  const coord = () => (grid ? Math.floor(r() * 12) - 4 : (r() - 0.5) * 40);
  const doc = { ids, x: ids.map(coord), y: ids.map(coord) };
  if (r() < 0.5) doc.title = `map ${Math.floor(r() * 100)}`;
  if (r() < 0.5) doc.axes = ['horizontal', 'vertical'];
  const columns = {};
  const nc = Math.floor(r() * 5);
  for (let k = 0; k < nc; k++) {
    const gap = r() < 0.5 ? r() * 0.4 : 0;
    if (r() < 0.5) {
      const skew = r() < 0.3;
      columns[`n${k}`] = { type: 'number', values: ids.map(() => (r() < gap ? null : skew ? Math.exp(r() * 6) : (r() - 0.5) * 10)) };
      if (r() < 0.5) columns[`n${k}`].unit = 'u';
    } else {
      const ncat = 1 + Math.floor(r() * 12);
      const cats = Array.from({ length: ncat }, (_, i) => `k${i}`);
      columns[`c${k}`] = { type: 'category', values: ids.map(() => (r() < gap ? null : cats[Math.floor(r() * ncat)])) };
      if (r() < 0.5) columns[`c${k}`].categories = cats;
    }
  }
  if (nc) doc.columns = columns;
  if (r() < 0.6) {
    const marks = {};
    for (let m = 0; m < 1 + Math.floor(r() * 3); m++) marks[`m${m}`] = { ids: ids.filter(() => r() < 0.2) };
    doc.marks = marks;
  }
  return doc;
}

test('random valid documents are accepted, keep their content, and have a stable record', () => {
  const r = rng(11);
  for (let t = 0; t < 300; t++) {
    const d = validDoc(r);
    const v = validateAtlas(d);
    assert.equal(v.ok, true, `${t}: ${v.errors.join('; ')}`);
    assert.deepEqual(v.doc.ids, d.ids);
    assert.deepEqual(v.doc.x, d.x);
    assert.deepEqual(v.doc.y, d.y);
    for (const [name, c] of Object.entries(d.columns ?? {})) assert.deepEqual(v.doc.columns[name].values, c.values, `${t} ${name}`);
    const a = buildAtlas(v.doc);
    assert.equal(a.n, d.ids.length);
    d.ids.forEach((id, i) => assert.equal(a.index(id), i));
    // a reference compile: NaN or -1 exactly where the document has null, the category by name
    for (const c of a.columns) {
      const src = d.columns[c.name].values;
      src.forEach((s, i) => {
        if (c.type === 'number') assert.ok(s === null ? Number.isNaN(c.values[i]) : c.values[i] === s, `${t} ${c.name}[${i}]`);
        else assert.equal(c.codes[i] < 0 ? null : c.categories[c.codes[i]], s, `${t} ${c.name}[${i}]`);
      });
    }
    for (const m of a.marks) assert.deepEqual(Array.from(m.indices, (i) => a.ids[i]).sort(), [...d.marks[m.name].ids].sort());
    assert.deepEqual(provenance(d), provenance(structuredClone(d)));
  }
});

test('nearestK agrees with a brute-force search on random maps, queries, masks, k and distance limits, including ties and queries outside the map', () => {
  const r = rng(22);
  for (let t = 0; t < 400; t++) {
    const d = validDoc(r, 150);
    const a = buildAtlas(validateAtlas(d).doc);
    const g = buildGrid(a, 1 + Math.floor(r() * 12));
    const mask = r() < 0.4 ? Uint8Array.from({ length: a.n }, () => (r() < 0.6 ? 1 : 0)) : null;
    const px = r() < 0.5 ? (r() - 0.5) * 60 : a.x[Math.floor(r() * a.n)];
    const py = r() < 0.5 ? (r() - 0.5) * 60 : a.y[Math.floor(r() * a.n)];
    const k = 1 + Math.floor(r() * 15);
    const maxD = r() < 0.3 ? r() * 10 : Infinity;
    const got = nearestK(a, g, px, py, k, mask, maxD);
    const all = [];
    for (let i = 0; i < a.n; i++) if (mask === null || mask[i]) all.push({ index: i, d2: (a.x[i] - px) ** 2 + (a.y[i] - py) ** 2 });
    all.sort((p, q) => p.d2 - q.d2 || p.index - q.index);
    const want = all.slice(0, k).map((o) => ({ index: o.index, distance: Math.sqrt(o.d2) })).filter((o) => o.distance <= maxD);
    assert.deepEqual(got, want, `${t}: n=${a.n} k=${k} q=(${px},${py}) maxD=${maxD}`);
  }
});

test('the lasso agrees with an independent winding-number test on random star-shaped polygons', () => {
  const r = rng(33);
  // winding number: counts how often the polygon goes round the point; for a simple polygon it is nonzero exactly when the point is inside
  const winding = (px, py, poly) => {
    let w = 0;
    for (let i = 0, n = poly.length / 2; i < n; i++) {
      const x1 = poly[2 * i], y1 = poly[2 * i + 1], x2 = poly[2 * ((i + 1) % n)], y2 = poly[2 * ((i + 1) % n) + 1];
      const cross = (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1);
      if (y1 <= py) { if (y2 > py && cross > 0) w++; } else if (y2 <= py && cross < 0) w--;
    }
    return w;
  };
  for (let t = 0; t < 300; t++) {
    const a = buildAtlas(validateAtlas(validDoc(r, 200)).doc);
    const m = 3 + Math.floor(r() * 9);
    const cx = (r() - 0.5) * 10, cy = (r() - 0.5) * 10;
    const poly = [];
    const angles = Array.from({ length: m }, () => r() * 2 * Math.PI).sort((p, q) => p - q);
    for (const ang of angles) { const rad = 0.5 + r() * 9.37; poly.push(cx + rad * Math.cos(ang) + 1e-7, cy + rad * Math.sin(ang) + 1e-7); }
    const mask = r() < 0.4 ? Uint8Array.from({ length: a.n }, () => (r() < 0.7 ? 1 : 0)) : null;
    const got = Array.from(selectPolygon(a, poly, mask));
    const want = [];
    for (let i = 0; i < a.n; i++) {
      if (mask && !mask[i]) continue;
      // a point within 1e-6 of an edge may be counted either way; the two methods only have to agree away from the edges
      const inside = winding(a.x[i], a.y[i], poly) !== 0;
      assert.equal(pointInPolygon(a.x[i], a.y[i], poly), inside, `${t} point ${i}`);
      if (inside) want.push(i);
    }
    assert.deepEqual(got, want, `${t}`);
  }
});

test('quantiles and summaries agree with a direct formula and keep their order, on random columns with gaps', () => {
  const r = rng(44);
  for (let t = 0; t < 300; t++) {
    const n = 1 + Math.floor(r() * 60);
    const vals = Array.from({ length: n }, () => (r() < 0.2 ? null : Math.round((r() - 0.3) * 1000) / 10));
    const col = { values: Float64Array.from(vals, (v) => (v === null ? NaN : v)) };
    const sel = r() < 0.5 ? null : Int32Array.from({ length: n }, (_, i) => i).filter(() => r() < 0.5);
    const s = numberStats(col, sel);
    const use = (sel === null ? vals : Array.from(sel, (i) => vals[i]));
    const real = use.filter((v) => v !== null).sort((p, q) => p - q);
    assert.equal(s.n, real.length);
    assert.equal(s.missing, use.length - real.length);
    if (real.length === 0) { assert.equal(s.median, null); continue; }
    // Hyndman and Fan type 7, written the long way round
    const q7 = (p) => { const h = (real.length - 1) * p, f = Math.floor(h); return f + 1 < real.length ? real[f] + (h - f) * (real[f + 1] - real[f]) : real[f]; };
    for (const [key, p] of [['q1', 0.25], ['median', 0.5], ['q3', 0.75]]) assert.ok(Math.abs(s[key] - q7(p)) < 1e-9, `${t} ${key}`);
    assert.equal(s.min, real[0]);
    assert.equal(s.max, real.at(-1));
    assert.ok(s.min <= s.q1 && s.q1 <= s.median && s.median <= s.q3 && s.q3 <= s.max);
    assert.ok(s.mean >= s.min - 1e-9 && s.mean <= s.max + 1e-9);
    assert.ok(Math.abs(s.mean - real.reduce((x, y) => x + y, 0) / real.length) < 1e-9);
    assert.equal(quantile(real, 0), real[0]);
    assert.equal(quantile(real, 1), real.at(-1));
  }
});

test('category statistics add up: counts sum to n, shares to 1', () => {
  const r = rng(55);
  for (let t = 0; t < 200; t++) {
    const a = buildAtlas(validateAtlas(validDoc(r)).doc);
    for (const c of a.columns.filter((x) => x.type === 'category')) {
      const sel = r() < 0.5 ? null : Int32Array.from({ length: a.n }, (_, i) => i).filter(() => r() < 0.5);
      const s = categoryStats(c, sel);
      assert.equal(s.counts.reduce((x, y) => x + y.n, 0), s.n);
      assert.equal(s.n + s.missing, sel === null ? a.n : sel.length);
      if (s.n) assert.ok(Math.abs(s.counts.reduce((x, y) => x + y.share, 0) - 1) < 1e-9);
    }
  }
});

test('filters agree with a point-by-point rule on random maps and random filters', () => {
  const r = rng(66);
  for (let t = 0; t < 300; t++) {
    const d = validDoc(r);
    const a = buildAtlas(validateAtlas(d).doc);
    const spec = { numbers: {}, categories: {} };
    for (const c of a.columns) {
      if (r() < 0.5) continue;
      if (c.type === 'number') {
        const f = {};
        if (r() < 0.7) f.min = Math.round((r() - 0.5) * 10 * 10) / 10;
        if (r() < 0.7) f.max = (f.min ?? -5) + r() * 8;
        if (r() < 0.5) f.missing = r() < 0.5;
        spec.numbers[c.name] = f;
      } else spec.categories[c.name] = { values: c.categories.filter(() => r() < 0.5), missing: r() < 0.5 };
    }
    const { mask, count } = applyFilters(a, spec);
    let n = 0;
    for (let i = 0; i < a.n; i++) {
      let pass = true;
      for (const [name, f] of Object.entries(spec.numbers)) {
        const v = d.columns[name].values[i];
        if (v === null) { if (f.missing !== true) pass = false; } else if ((f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) pass = false;
      }
      for (const [name, f] of Object.entries(spec.categories)) {
        const v = d.columns[name].values[i];
        if (v === null) { if (f.missing !== true) pass = false; } else if (!f.values.includes(v)) pass = false;
      }
      assert.equal(mask[i], pass ? 1 : 0, `${t} point ${i}`);
      n += pass ? 1 : 0;
    }
    assert.equal(count, n);
  }
});

test('colour slots agree with the stated formula, never decrease with the value, and put the ends in the first and last step', () => {
  const r = rng(77);
  for (let t = 0; t < 300; t++) {
    const a = buildAtlas(validateAtlas(validDoc(r)).doc);
    for (const c of a.columns) {
      for (const robust of [false, true]) {
        const s = colorSpec(a, c.name, { robust });
        assert.equal(s.slot.length, a.n);
        if (c.type === 'category') {
          for (let i = 0; i < a.n; i++) assert.equal(s.slot[i], c.codes[i] < 0 ? MISSING : Math.min(c.codes[i], SLOTS), `${t} ${c.name}`);
          continue;
        }
        const pairs = [];
        for (let i = 0; i < a.n; i++) {
          if (Number.isNaN(c.values[i])) { assert.equal(s.slot[i], MISSING); continue; }
          assert.ok(s.slot[i] >= 0 && s.slot[i] < BINS, `${t} ${c.name}: slot ${s.slot[i]}`);
          pairs.push([c.values[i], s.slot[i]]);
        }
        if (!pairs.length) { assert.equal(s.domain, null); continue; }
        const [lo, hi] = s.domain;
        for (const [v, slot] of pairs) {
          const want = hi > lo ? Math.max(0, Math.min(BINS - 1, Math.floor(((v - lo) / (hi - lo)) * BINS))) : 0;
          assert.equal(slot, want, `${t} ${c.name} ${v}`);
        }
        pairs.sort((p, q) => p[0] - q[0]);
        for (let i = 1; i < pairs.length; i++) assert.ok(pairs[i][1] >= pairs[i - 1][1], `${t} ${c.name}: slots must not decrease with the value`);
        if (!robust && hi > lo) { assert.equal(pairs[0][1], 0); assert.equal(pairs.at(-1)[1], BINS - 1); }
        assert.equal(s.clipped.low, pairs.filter(([v]) => v < lo).length);
        assert.equal(s.clipped.high, pairs.filter(([v]) => v > hi).length);
      }
    }
  }
});

test('combining selections agrees with set arithmetic, on random lists', () => {
  const r = rng(88);
  const pick = () => Int32Array.from(new Set(Array.from({ length: Math.floor(r() * 30) }, () => Math.floor(r() * 40)))).sort();
  for (let t = 0; t < 500; t++) {
    const cur = pick(), inc = pick();
    const C = new Set(cur), I = new Set(inc);
    const want = {
      replace: [...I], add: [...new Set([...C, ...I])], remove: [...C].filter((i) => !I.has(i)),
      toggle: [...C].filter((i) => !I.has(i)).concat([...I].filter((i) => !C.has(i))),
    };
    for (const [mode, w] of Object.entries(want)) assert.deepEqual(Array.from(mergeSelection(cur, inc, mode)), w.sort((p, q) => p - q), `${t} ${mode}`);
  }
});

test('the view maps screen and map positions both ways, zooming keeps the anchor in place, and panning is undone by panning back', () => {
  const r = rng(99);
  const close = (p, q, tol = 1e-9) => Math.abs(p - q) <= tol * Math.max(1, Math.abs(p), Math.abs(q));
  for (let t = 0; t < 500; t++) {
    const w = 50 + r() * 900, h = 50 + r() * 700;
    const ext = { x: [(r() - 0.5) * 100, 0], y: [(r() - 0.5) * 100, 0] };
    ext.x[1] = ext.x[0] + r() * 80; ext.y[1] = ext.y[0] + r() * 80;
    const v = fitView(ext, w, h, r() * 24); // the padding is less than half of the smallest box, as in the page
    assert.ok(v.scale > 0 && finite(v.scale));
    const px = (r() - 0.5) * 200, py = (r() - 0.5) * 200;
    const [sx, sy] = toScreen(v, w, h, px, py);
    const [mx, my] = toMap(v, w, h, sx, sy);
    assert.ok(close(mx, px) && close(my, py), `${t} round trip`);
    const factor = Math.exp((r() - 0.5) * 6), ax = r() * w, ay = r() * h;
    const z = zoomAt(v, factor, ax, ay, w, h);
    const [bx, by] = toMap(v, w, h, ax, ay), [cx, cy] = toMap(z, w, h, ax, ay);
    assert.ok(close(bx, cx, 1e-8) && close(by, cy, 1e-8), `${t} anchor`);
    assert.ok(close(z.scale, v.scale * factor));
    const dx = (r() - 0.5) * 300, dy = (r() - 0.5) * 300;
    const back = panView(panView(v, dx, dy), -dx, -dy);
    assert.ok(close(back.cx, v.cx) && close(back.cy, v.cy) && back.scale === v.scale, `${t} pan`);
    // the extent fits in the box with the padding it was given
    const [lx, ly] = toScreen(v, w, h, ext.x[0], ext.y[0]), [hx, hy] = toScreen(v, w, h, ext.x[1], ext.y[1]);
    assert.ok(lx >= -1e-6 && hx <= w + 1e-6 && hy >= -1e-6 && ly <= h + 1e-6, `${t} fit`);
  }
});

test('the keyboard hop only ever moves to a visible point that lies within 60 degrees of the direction, and is the nearest such one', () => {
  const r = rng(111);
  for (let t = 0; t < 300; t++) {
    const a = buildAtlas(validateAtlas(validDoc(r, 100)).doc);
    const g = buildGrid(a);
    const mask = r() < 0.4 ? Uint8Array.from({ length: a.n }, () => (r() < 0.7 ? 1 : 0)) : null;
    const from = Math.floor(r() * a.n);
    const ang = r() * 2 * Math.PI, dx = Math.cos(ang), dy = Math.sin(ang);
    const got = hop(a, g, from, dx * 3, dy * 3, mask);
    // brute force over the 60 nearest, as the rule says
    const order = [];
    for (let i = 0; i < a.n; i++) if ((mask === null || mask[i]) && i !== from) order.push({ i, d: Math.hypot(a.x[i] - a.x[from], a.y[i] - a.y[from]) });
    order.sort((p, q) => p.d - q.d || p.i - q.i);
    const near = order.slice(0, 60).filter((o) => o.d > 0 && ((a.x[o.i] - a.x[from]) * dx + (a.y[o.i] - a.y[from]) * dy) / o.d >= 0.5);
    // the search lists 61 nearest including the start itself, which is masked or not; both give the same 60 candidates unless the start is visible
    if (mask === null || mask[from]) assert.equal(got, near.length ? near[0].i : -1, `${t}`);
    else if (got >= 0) assert.ok(mask[got] === 1);
  }
});

test('a selection summary agrees with summaries worked out directly', () => {
  const r = rng(122);
  for (let t = 0; t < 100; t++) {
    const a = buildAtlas(validateAtlas(validDoc(r)).doc);
    const sel = Int32Array.from({ length: a.n }, (_, i) => i).filter(() => r() < 0.4);
    const s = summarizeSelection(a, sel);
    assert.equal(s.n, sel.length);
    if (sel.length) {
      assert.ok(Math.abs(s.centroid[0] - sel.reduce((x, i) => x + a.x[i], 0) / sel.length) < 1e-9);
      assert.ok(Math.abs(s.centroid[1] - sel.reduce((x, i) => x + a.y[i], 0) / sel.length) < 1e-9);
    } else assert.equal(s.centroid, null);
    s.columns.forEach((c, k) => assert.deepEqual(c.selection, a.columns[k].type === 'number' ? numberStats(a.columns[k], sel) : categoryStats(a.columns[k], sel)));
  }
});

// ---- hostile input, at random -------------------------------------------------------------------------------------

function mutate(d, r) {
  const c = structuredClone(d);
  const paths = [];
  const walk = (o, p) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) { paths.push([...p, k]); walk(o[k], [...p, k]); } };
  walk(c, []);
  const n = 1 + Math.floor(r() * 3);
  for (let i = 0; i < n && paths.length; i++) {
    const p = paths[Math.floor(r() * paths.length)];
    let o = c;
    for (const k of p.slice(0, -1)) { if (o === null || typeof o !== 'object') { o = null; break; } o = o[k]; }
    if (o === null || typeof o !== 'object') continue;
    const last = p.at(-1);
    const how = r();
    if (how < 0.15) delete o[last];
    else if (how < 0.2 && Array.isArray(o)) o.splice(Number(last), 1);
    else if (how < 0.25) o[`extra${i}`] = 1;
    else o[last] = ODD[Math.floor(r() * ODD.length)];
  }
  return c;
}

test('random damage to a valid document never throws: it is either refused with messages or accepted and then safe to use', () => {
  const r = rng(133);
  let accepted = 0, refused = 0;
  for (let t = 0; t < 1500; t++) {
    const bad = mutate(validDoc(r, 25), r);
    let v;
    assert.doesNotThrow(() => { v = validateAtlas(bad); }, show(bad));
    assert.equal(typeof v.ok, 'boolean');
    if (!v.ok) {
      refused++;
      assert.equal(v.doc, null);
      assert.ok(v.errors.length >= 1 && v.errors.length <= LIMITS.problems + 1);
      assert.ok(v.errors.every((e) => typeof e === 'string' && e.length > 5 && !e.includes('[object') && !e.includes('=>')), `${show(bad)} -> ${v.errors}`);
      assert.throws(() => provenance(bad), RangeError);
    } else {
      accepted++;
      const a = buildAtlas(v.doc);
      const g = buildGrid(a);
      const near = nearestK(a, g, 0, 0, 5);
      assert.ok(near.every((o) => finite(o.distance)), show(bad));
      for (const c of a.columns) { colorSpec(a, c.name); colorSpec(a, c.name, { robust: true }); }
      assert.ok(finite(provenance(bad).counts.points));
      summarizeSelection(a, Int32Array.of(0));
    }
  }
  assert.ok(accepted > 50 && refused > 500, `a mix of both was exercised: ${accepted} accepted, ${refused} refused`);
});

test('random tables: parseCsv returns what was written, whatever the fields contain', () => {
  const r = rng(144);
  const pool = ['a', 'b', ' ', ',', '"', '\n', '\r\n', '\r', 'é', '😀', '1', '.', '-'];
  const field = () => Array.from({ length: Math.floor(r() * 6) }, () => pool[Math.floor(r() * pool.length)]).join('');
  const write = (f) => (/[",\r\n]/.test(f) || f === '' || /^\s|\s$/.test(f) ? `"${f.replace(/"/g, '""')}"` : f);
  for (let t = 0; t < 600; t++) {
    const cols = 2 + Math.floor(r() * 4), nrows = 1 + Math.floor(r() * 8);
    const rows = Array.from({ length: nrows }, () => Array.from({ length: cols }, field));
    const eol = ['\n', '\r\n'][Math.floor(r() * 2)];
    const text = (r() < 0.2 ? '﻿' : '') + rows.map((row) => row.map(write).join(',')).join(eol) + (r() < 0.5 ? eol : '');
    assert.deepEqual(parseCsv(text), rows, show(text));
  }
});

test('random tables: a document made from a table has the table\'s values and passes the validator', () => {
  const r = rng(155);
  for (let t = 0; t < 200; t++) {
    const n = 1 + Math.floor(r() * 30);
    const rows = Array.from({ length: n }, (_, i) => [`id${i}`, String((r() - 0.5) * 100), String(Math.round(r() * 1e4) / 100), r() < 0.2 ? '' : String(Math.round(r() * 100)), r() < 0.2 ? '' : ['u', 'v', 'w'][Math.floor(r() * 3)]]);
    const text = ['name,px,py,val,grp', ...rows.map((x) => x.join(','))].join('\n');
    const d = atlasFromCsv(text, { id: 'name', x: 'px', y: 'py', numbers: [{ column: 'val' }], categories: [{ column: 'grp' }], marks: [{ column: 'grp', equals: 'u', name: 'u' }] });
    const v = validateAtlas(d);
    assert.equal(v.ok, true, v.errors.join('; '));
    rows.forEach((x, i) => {
      assert.equal(d.x[i], Number(x[1]));
      assert.equal(d.columns.val.values[i], x[3] === '' ? null : Number(x[3]));
      assert.equal(d.columns.grp.values[i], x[4] === '' ? null : x[4]);
    });
    assert.deepEqual(d.marks.u.ids, rows.filter((x) => x[4] === 'u').map((x) => x[0]));
  }
});
