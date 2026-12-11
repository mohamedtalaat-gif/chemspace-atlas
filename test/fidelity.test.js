import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAtlas, buildAtlas, withColumns, allStats, colorSpec, applyFilters, provenance } from '../src/core.js';
import {
  CHECK, CHECK_COLUMNS, rng, samplePoints, samplePairs, spearman, checkPlan, fidelityRunner, checkFidelity, summarizeCheck, checkColumns, comparePoint,
} from '../src/fidelity.js';

const R = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const close = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} and ${b} differ by ${Math.abs(a - b)}`);

/** An atlas from map positions and a reference. */
function atlasOf(x, y, reference) {
  const n = x.length;
  const v = validateAtlas({ ids: Array.from({ length: n }, (_, i) => `p${i}`), x, y, reference });
  assert.equal(v.ok, true, v.errors.join('; '));
  return buildAtlas(v.doc);
}

/**
 * Random documents. `ties` puts the map on a coarse grid and the original space on small whole numbers (or short
 * fingerprints), so that many distances are equal and the order decided by the file position matters.
 */
function randomAtlas(r, { n, kind, ties }) {
  const x = Array.from({ length: n }, () => (ties ? Math.floor(r() * 6) : (r() - 0.5) * 30));
  const y = Array.from({ length: n }, () => (ties ? Math.floor(r() * 6) : (r() - 0.5) * 30));
  let reference;
  if (kind === 'tanimoto') {
    const width = ties ? 6 : 40;
    reference = { metric: 'tanimoto', width, bits: Array.from({ length: n }, () => { const row = []; for (let b = 0; b < width; b++) if (r() < (ties ? 0.4 : 0.15)) row.push(b); return row; }) };
  } else {
    const d = 1 + Math.floor(r() * 5);
    let features = Array.from({ length: n }, () => Array.from({ length: d }, () => (ties ? Math.floor(r() * 3) : (r() - 0.5) * 10)));
    if (kind === 'cosine') features = features.map((row) => (row.every((v) => v === 0) ? row.map(() => 1) : row));
    reference = { metric: kind, features };
    if (kind === 'euclidean' && r() < 0.3) reference.scale = 'standardize';
  }
  return atlasOf(x, y, reference);
}

/** The check done the long way: every other point sorted by (distance, file position) in both spaces, then counted. */
function brute(atlas, k) {
  const n = atlas.n, out = { overlap: [], trust: [], continuity: [], tiedRef: 0, tiedMap: 0 };
  for (let i = 0; i < n; i++) {
    const others = [];
    for (let j = 0; j < n; j++) if (j !== i) others.push({ j, dr: atlas.reference.dist(i, j), dm: Math.sqrt((atlas.x[j] - atlas.x[i]) ** 2 + (atlas.y[j] - atlas.y[i]) ** 2) });
    const byRef = others.slice().sort((a, b) => a.dr - b.dr || a.j - b.j);
    const byMap = others.slice().sort((a, b) => a.dm - b.dm || a.j - b.j);
    const A = byRef.slice(0, k).map((o) => o.j), B = byMap.slice(0, k).map((o) => o.j);
    const posRef = new Map(byRef.map((o, p) => [o.j, p + 1])), posMap = new Map(byMap.map((o, p) => [o.j, p + 1]));
    out.overlap.push(A.filter((j) => B.includes(j)).length / k);
    let tp = 0, cp = 0;
    for (const j of B) if (!A.includes(j)) tp += posRef.get(j) - k;
    for (const j of A) if (!B.includes(j)) cp += posMap.get(j) - k;
    const worst = (k * (2 * n - 3 * k - 1)) / 2;
    out.trust.push(1 - tp / worst);
    out.continuity.push(1 - cp / worst);
    if (byRef[k - 1].dr === byRef[k].dr) out.tiedRef++;
    if (byMap[k - 1].dm === byMap[k].dm) out.tiedMap++;
  }
  return out;
}

test('a map that is the original space itself keeps every neighbour: all measures are exactly one', () => {
  const r = R(4);
  const x = Array.from({ length: 80 }, () => r() * 10), y = Array.from({ length: 80 }, () => r() * 10);
  for (const metric of ['euclidean', 'manhattan']) {
    const a = atlasOf(x, y, { metric, features: x.map((v, i) => [v, y[i]]) });
    if (metric === 'manhattan') continue; // a map is Euclidean, so only that metric can be matched exactly
    const res = checkFidelity(a, { k: 7 });
    assert.deepEqual([res.overlap.mean, res.trust.mean, res.continuity.mean], [1, 1, 1]);
    assert.equal(res.spearman.rho, 1);
    assert.deepEqual(res.ties, { original: 0, map: 0 });
    assert.ok(res.perPoint.overlap.every((v) => v === 1));
  }
});

test('the check equals a full sort of every point, on random data and on data full of ties, for every metric and several k', () => {
  const r = R(99);
  let cases = 0, tiesSeen = 0;
  for (const kind of ['euclidean', 'manhattan', 'cosine', 'tanimoto']) {
    for (const ties of [false, true]) {
      for (let rep = 0; rep < 4; rep++) {
        const n = 22 + Math.floor(r() * 40);
        const atlas = randomAtlas(r, { n, kind, ties });
        const k = 1 + Math.floor(r() * Math.min(9, Math.floor((n - 1) / 2) - 1));
        const want = brute(atlas, k);
        const got = checkFidelity(atlas, { k, points: 'all' });
        for (let i = 0; i < n; i++) {
          close(got.perPoint.overlap[i], want.overlap[i]);
          close(got.perPoint.trust[i], want.trust[i]);
          close(got.perPoint.continuity[i], want.continuity[i]);
        }
        assert.deepEqual(got.ties, { original: want.tiedRef, map: want.tiedMap }, `${kind} ties ${ties} n ${n} k ${k}`);
        tiesSeen += want.tiedRef + want.tiedMap;
        const mean = (v) => v.reduce((s, t) => s + t, 0) / v.length;
        close(got.overlap.mean, mean(want.overlap));
        close(got.trust.mean, mean(want.trust));
        close(got.continuity.mean, mean(want.continuity));
        cases++;
      }
    }
  }
  assert.equal(cases, 32);
  assert.ok(tiesSeen > 100, `the tie cases must contain ties (${tiesSeen})`);
});

test('every share lies between 0 and 1, and the best and worst possible orderings give exactly 1 and about 0', () => {
  const r = R(3);
  for (let rep = 0; rep < 10; rep++) {
    const atlas = randomAtlas(r, { n: 40, kind: 'euclidean', ties: rep % 2 === 0 });
    const res = checkFidelity(atlas, { k: 5 });
    for (const key of ['overlap', 'trust', 'continuity']) for (const v of res.perPoint[key]) assert.ok(v >= 0 && v <= 1, `${key} ${v}`);
  }
  // On a line, put the map in the opposite order of distance from the first point: its map neighbours are its farthest points.
  const n = 41, f = Array.from({ length: n }, (_, i) => [i]);
  const x = Array.from({ length: n }, (_, i) => (i === 0 ? 0 : 1000 - i)); // everyone else is placed far away, the nearer in the original, the farther on the map
  const a = atlasOf(x, new Array(n).fill(0), { metric: 'euclidean', features: f });
  const res = checkFidelity(a, { k: 5, points: 'all' });
  assert.equal(res.perPoint.overlap[0], 0);
  assert.ok(res.perPoint.trust[0] < 0.05, `trust at the worst point ${res.perPoint.trust[0]}`);
  assert.ok(res.perPoint.continuity[0] < 0.05, `continuity at the worst point ${res.perPoint.continuity[0]}`);
});

test('a map with its positions shuffled keeps about k/(n-1) of the neighbours, about half the trust, and no rank correlation', () => {
  const r = R(17);
  const n = 300, k = 10;
  const features = Array.from({ length: n }, () => [r() * 10, r() * 10, r() * 10]);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const a = atlasOf(order.map((i) => features[i][0]), order.map((i) => features[i][1]), { metric: 'euclidean', features: order.map((_, p) => features[p]) });
  const res = checkFidelity(a, { k, points: 'all' });
  assert.equal(res.baseline.overlap, k / (n - 1));
  assert.ok(Math.abs(res.overlap.mean - k / (n - 1)) < 0.015, `overlap ${res.overlap.mean} against ${k / (n - 1)}`);
  assert.ok(res.trust.mean > 0.4 && res.trust.mean < 0.6, `trust ${res.trust.mean}`);
  assert.ok(res.continuity.mean > 0.4 && res.continuity.mean < 0.6, `continuity ${res.continuity.mean}`);
  assert.ok(Math.abs(res.spearman.rho) < 0.1, `rho ${res.spearman.rho}`);
});

test('a check run in slices gives exactly what one run gives, and a result is only available once all slices are done', () => {
  const atlas = randomAtlas(R(31), { n: 50, kind: 'tanimoto', ties: false });
  const whole = checkFidelity(atlas, { k: 4 });
  const run = fidelityRunner(atlas, { k: 4 });
  assert.equal(run.done, false);
  assert.throws(() => run.result(), /not finished/);
  let steps = 0;
  while (!run.done) { run.step(7); steps++; assert.ok(run.progress().done <= 50); }
  assert.equal(steps, Math.ceil(50 / 7));
  assert.deepEqual(run.progress(), { done: 50, total: 50 });
  const sliced = run.result();
  assert.deepEqual(summarizeCheck(sliced), summarizeCheck(whole));
  for (const key of ['overlap', 'trust', 'continuity']) assert.deepEqual(sliced.perPoint[key], whole.perPoint[key], key);
  assert.equal(run.step(5), 50, 'stepping after the end does nothing');
  assert.equal(run.result(), run.result(), 'the result is made once');
  const zero = fidelityRunner(atlas, { k: 4 });
  assert.equal(zero.step(0), 0);
  assert.equal(zero.step(-3), 0);
});

test('a sample is drawn with the seed, says it is a sample, leaves the other points without a value, and agrees with the full check where it looked', () => {
  const atlas = randomAtlas(R(8), { n: 200, kind: 'euclidean', ties: false });
  const all = checkFidelity(atlas, { k: 6, points: 'all' });
  const sample = checkFidelity(atlas, { k: 6, points: 40, seed: 5 });
  assert.equal(all.sampled, false);
  assert.equal(all.overlap.se, null, 'a full check is exact, so it has no standard error');
  assert.equal(sample.sampled, true);
  assert.equal(sample.evaluated, 40);
  assert.ok(sample.overlap.se > 0);
  let looked = 0;
  for (let i = 0; i < 200; i++) {
    if (Number.isNaN(sample.perPoint.overlap[i])) { assert.ok(Number.isNaN(sample.perPoint.trust[i]) && Number.isNaN(sample.perPoint.continuity[i])); continue; }
    looked++;
    assert.equal(sample.perPoint.overlap[i], all.perPoint.overlap[i]);
    assert.equal(sample.perPoint.trust[i], all.perPoint.trust[i]);
    assert.equal(sample.perPoint.continuity[i], all.perPoint.continuity[i]);
  }
  assert.equal(looked, 40);
  assert.deepEqual(Array.from(sample.points), Array.from(samplePoints(200, 40, 5)));
  assert.deepEqual(summarizeCheck(checkFidelity(atlas, { k: 6, points: 40, seed: 5 })), summarizeCheck(sample), 'the same seed repeats');
  assert.notDeepEqual(Array.from(checkFidelity(atlas, { k: 6, points: 40, seed: 6 }).points), Array.from(sample.points));
});

test('the standard error of a sample is honest: the mean of the full check lies within three standard errors, for every seed tried', () => {
  const r = R(41);
  const n = 400;
  // a map that is half right: a noisy copy of the original, so that the per-point overlap really varies
  const feats = Array.from({ length: n }, () => [r() * 10, r() * 10]);
  const atlas = atlasOf(feats.map((f) => f[0] + (r() - 0.5) * 2), feats.map((f) => f[1] + (r() - 0.5) * 2), { metric: 'euclidean', features: feats });
  const all = checkFidelity(atlas, { k: 8, points: 'all' });
  assert.ok(all.overlap.mean > 0.2 && all.overlap.mean < 0.9, `the test needs a middling map (${all.overlap.mean})`);
  for (const key of ['overlap', 'trust', 'continuity']) {
    let inside = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const s = checkFidelity(atlas, { k: 8, points: 80, seed });
      if (Math.abs(s[key].mean - all[key].mean) <= 3 * s[key].se) inside++;
    }
    assert.ok(inside >= 29, `${key}: ${inside} of 30 samples contain the exact mean within 3 standard errors`);
  }
  const s = checkFidelity(atlas, { k: 8, points: 80, seed: 1 });
  for (const key of ['overlap', 'trust', 'continuity']) { // the formula, from the 80 values: s.d. with n-1, times the finite-population factor
    const v = Array.from(s.points, (i) => s.perPoint[key === 'overlap' ? 'overlap' : key][i]);
    const mean = v.reduce((t, u) => t + u, 0) / 80, sd2 = v.reduce((t, u) => t + (u - mean) ** 2, 0) / 79;
    close(s[key].mean, mean);
    close(s[key].se, Math.sqrt((1 - 80 / n) * sd2 / 80));
  }
  const everything = checkFidelity(atlas, { k: 8, points: 399, seed: 1 });
  assert.ok(everything.overlap.se < s.overlap.se, 'looking at more of the points narrows the error');
});

test('the points are drawn without repeats, in ascending order, evenly, and every point when all of them are wanted', () => {
  const a = samplePoints(1000, 50, 3);
  assert.equal(a.length, 50);
  assert.equal(new Set(a).size, 50);
  assert.ok(a.every((v, i) => v >= 0 && v < 1000 && (i === 0 || v > a[i - 1])));
  assert.deepEqual(Array.from(samplePoints(7, 7, 99)), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(Array.from(samplePoints(1, 1)), [0]);
  const hits = new Int32Array(10);
  for (let seed = 0; seed < 4000; seed++) for (const i of samplePoints(10, 3, seed)) hits[i]++;
  for (const h of hits) assert.ok(h > 1200 * 0.9 && h < 1200 * 1.1, `each of 10 points should be drawn about 1200 times, got ${Array.from(hits)}`);
  for (const bad of [[0, 1], [5, 0], [5, 6], [5, 1.5], [2 ** 31, 1]]) assert.throws(() => samplePoints(...bad), RangeError, String(bad));
});

test('pairs: every pair once when they are few enough, otherwise the number asked for, never a point with itself, the same for the same seed', () => {
  const all = samplePairs(6, 100);
  assert.equal(all.exact, true);
  assert.equal(all.a.length, 15);
  assert.deepEqual(new Set(Array.from(all.a, (v, p) => `${v}-${all.b[p]}`)).size, 15);
  assert.ok(Array.from(all.a).every((v, p) => v < all.b[p]));
  const some = samplePairs(1000, 5000, 7);
  assert.equal(some.exact, false);
  assert.equal(some.a.length, 5000);
  assert.ok(Array.from(some.a).every((v, p) => v !== some.b[p] && v >= 0 && v < 1000 && some.b[p] >= 0 && some.b[p] < 1000));
  assert.deepEqual(samplePairs(1000, 5000, 7), some);
  assert.notDeepEqual(samplePairs(1000, 5000, 8).a, some.a);
  const seen = new Int32Array(1000);
  for (let p = 0; p < some.a.length; p++) { seen[some.a[p]]++; seen[some.b[p]]++; }
  const mean = 10000 / 1000;
  assert.ok(Array.from(seen).every((c) => c < mean * 3), 'no point is over-represented');
  assert.throws(() => samplePairs(1, 5), RangeError);
  assert.throws(() => samplePairs(5, 0), RangeError);
  assert.throws(() => samplePairs(5, 2e6), RangeError);
});

test("Spearman's correlation: known values, ties by mean rank, and a naive computation on random lists", () => {
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
  assert.equal(spearman([1, 2, 3, 4], [40, 30, 20, 10]), -1);
  assert.equal(spearman([1, 2, 3, 4, 5], [1, 8, 27, 64, 125]), 1, 'only the order counts');
  close(spearman([1, 2, 2, 3], [1, 3, 2, 4]), 4.5 / Math.sqrt(22.5)); // worked by hand: ranks [1, 2.5, 2.5, 4] and [1, 3, 2, 4]
  assert.equal(spearman([1, 1, 1, 1], [1, 2, 3, 4]), null, 'a constant list has no correlation');
  assert.equal(spearman([1, 2], [1, 2]), null, 'two pairs say nothing');
  assert.throws(() => spearman([1, 2, 3], [1, 2]), RangeError);
  const r = R(6);
  for (let rep = 0; rep < 40; rep++) {
    const m = 5 + Math.floor(r() * 40);
    const a = Array.from({ length: m }, () => Math.floor(r() * (rep % 2 ? 6 : 1000))), b = Array.from({ length: m }, () => Math.floor(r() * (rep % 3 ? 6 : 1000)));
    const rank = (v) => v.map((t) => v.filter((u) => u < t).length + (v.filter((u) => u === t).length + 1) / 2);
    const ra = rank(a), rb = rank(b), ma = ra.reduce((s, t) => s + t, 0) / m, mb = rb.reduce((s, t) => s + t, 0) / m;
    const sab = ra.reduce((s, t, i) => s + (t - ma) * (rb[i] - mb), 0), saa = ra.reduce((s, t) => s + (t - ma) ** 2, 0), sbb = rb.reduce((s, t) => s + (t - mb) ** 2, 0);
    const want = saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
    const got = spearman(a, b);
    if (want === null) assert.equal(got, null); else close(got, want);
  }
});

test('the rank correlation of a check is that of the pairs it names, exact when every pair fits', () => {
  const atlas = randomAtlas(R(12), { n: 30, kind: 'manhattan', ties: false });
  const res = checkFidelity(atlas, { k: 3, pairs: 435 });
  assert.equal(res.spearman.exact, true);
  assert.equal(res.spearman.pairs, 435);
  const pr = samplePairs(30, 435, 1);
  const dr = Array.from(pr.a, (i, p) => atlas.reference.dist(i, pr.b[p])), dm = Array.from(pr.a, (i, p) => Math.hypot(atlas.x[i] - atlas.x[pr.b[p]], atlas.y[i] - atlas.y[pr.b[p]]));
  close(res.spearman.rho, spearman(dr, dm), 1e-9);
  const big = randomAtlas(R(13), { n: 120, kind: 'euclidean', ties: false });
  const s = checkFidelity(big, { k: 3, points: 10, pairs: 500, seed: 9 });
  assert.deepEqual([s.spearman.exact, s.spearman.pairs, s.spearman.seed], [false, 500, 9]);
  const named = samplePairs(120, 500, 9);
  close(s.spearman.rho, spearman(Array.from(named.a, (i, p) => big.reference.dist(i, named.b[p])), Array.from(named.a, (i, p) => Math.hypot(big.x[i] - big.x[named.b[p]], big.y[i] - big.y[named.b[p]]))), 1e-9);
  assert.notEqual(s.spearman.rho, checkFidelity(big, { k: 3, points: 10, pairs: 500, seed: 10 }).spearman.rho, 'another seed draws other pairs');
});

test('comparing one point lists both neighbourhoods with their distances in each space and their rank in the other ordering', () => {
  const r = R(2);
  for (const kind of ['euclidean', 'tanimoto']) {
    for (const ties of [false, true]) {
      const atlas = randomAtlas(r, { n: 45, kind, ties });
      const k = 6;
      for (const i of [0, 17, 44]) {
        const c = comparePoint(atlas, i, k);
        const others = [];
        for (let j = 0; j < atlas.n; j++) if (j !== i) others.push({ j, dr: atlas.reference.dist(i, j), dm: Math.sqrt((atlas.x[j] - atlas.x[i]) ** 2 + (atlas.y[j] - atlas.y[i]) ** 2) });
        const byRef = others.slice().sort((a, b) => a.dr - b.dr || a.j - b.j), byMap = others.slice().sort((a, b) => a.dm - b.dm || a.j - b.j);
        assert.deepEqual(c.original.map((o) => o.index), byRef.slice(0, k).map((o) => o.j));
        assert.deepEqual(c.map.map((o) => o.index), byMap.slice(0, k).map((o) => o.j));
        c.original.forEach((o, p) => { assert.equal(o.reference, byRef[p].dr); assert.equal(o.map, byRef[p].dm); assert.equal(o.rank, byMap.findIndex((t) => t.j === o.index) + 1); assert.equal(o.id, `p${o.index}`); });
        c.map.forEach((o, p) => { assert.equal(o.map, byMap[p].dm); assert.equal(o.reference, byMap[p].dr); assert.equal(o.rank, byRef.findIndex((t) => t.j === o.index) + 1); });
        const A = new Set(c.original.map((o) => o.index));
        assert.equal(c.shared, c.map.filter((o) => A.has(o.index)).length);
        assert.equal(c.overlap, c.shared / k);
        assert.ok(c.original.every((o) => o.shared === c.map.some((m) => m.index === o.index)));
        assert.ok(c.original.every((o, p) => p === 0 || o.reference >= c.original[p - 1].reference));
        assert.equal(c.index, i);
        assert.equal(c.id, `p${i}`);
        assert.equal(c.overlap, checkFidelity(atlas, { k, points: 'all' }).perPoint.overlap[i], 'the same overlap as the check gives for the point');
      }
    }
  }
  const atlas = randomAtlas(R(1), { n: 30, kind: 'euclidean', ties: false });
  assert.throws(() => comparePoint(atlas, 30), RangeError);
  assert.throws(() => comparePoint(atlas, -1), RangeError);
  assert.throws(() => comparePoint(atlas, 1.5), RangeError);
  assert.throws(() => comparePoint(atlas, 0, 15), /needs more than 30 points/);
});

test('the plan says how many points fit in the budget, never fewer than the minimum, and refuses what cannot be checked', () => {
  const small = randomAtlas(R(5), { n: 60, kind: 'euclidean', ties: false });
  const p = checkPlan(small, { k: 5 });
  assert.deepEqual([p.available, p.n, p.points, p.all], [true, 60, 60, true]);
  assert.equal(p.steps, p.points * p.stepsPerPoint);
  const squeezed = checkPlan(small, { k: 5, budget: 1 });
  assert.equal(squeezed.points, 60, 'at least the minimum, which is all of a small map');
  const n = 3000;
  const big = atlasOf(Array.from({ length: n }, (_, i) => i % 50), Array.from({ length: n }, (_, i) => Math.floor(i / 50)), { metric: 'euclidean', features: Array.from({ length: n }, (_, i) => [i % 50, Math.floor(i / 50), 1, 2]) });
  const a = checkPlan(big, { budget: 5e7 });
  assert.equal(a.available, true);
  assert.ok(a.points < n && a.points >= CHECK.minPoints, `${a.points}`);
  assert.equal(a.stepsPerPoint, n * (6 + 8 + 2 * 10), 'a step is one turn of a distance loop: the numbers of a row, plus 8 for the map and the selection, plus 2 for each neighbour');
  assert.equal(a.points, Math.floor(5e7 / a.stepsPerPoint));
  assert.ok(a.steps <= 5e7 + a.stepsPerPoint, 'within the budget, to the point');
  assert.ok(checkPlan(big, { budget: 5e7 }).points < checkPlan(big, { budget: 1e8 }).points, 'a larger budget checks more');
  assert.equal(checkPlan(big, { budget: 1 }).points, CHECK.minPoints);
  assert.equal(checkPlan(big, { points: 'all' }).points, n);
  assert.equal(checkPlan(big, { points: 25 }).points, 25);
  assert.equal(checkPlan(big, { points: 25 }).all, false);
  const none = atlasOf([0, 1, 2], [0, 1, 2]);
  assert.equal(checkPlan(none).available, false);
  assert.match(checkPlan(none).reason, /no original space/);
  const tiny = atlasOf([0, 1, 2, 3], [0, 0, 0, 0], { metric: 'euclidean', features: [[0], [1], [2], [3]] });
  assert.match(checkPlan(tiny, { k: 2 }).reason, /more than 4 points/);
  assert.equal(checkPlan(tiny, { k: 1 }).available, true);
  for (const bad of [{ k: 0 }, { k: 1.5 }, { k: CHECK.maxK + 1 }, { k: '10' }, { budget: 0 }, { budget: NaN }, { budget: '5' }, { points: 0 }, { points: n + 1 }, { points: 'most' }, { points: 2.5 }]) assert.throws(() => checkPlan(big, bad), RangeError, JSON.stringify(bad));
});

test('a check refuses what it cannot do, in plain words', () => {
  const none = atlasOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21], new Array(22).fill(0));
  assert.throws(() => checkFidelity(none), /no original space/);
  assert.throws(() => comparePoint(none, 0), /no original space/);
  const atlas = randomAtlas(R(2), { n: 30, kind: 'euclidean', ties: false });
  for (const bad of [{ seed: -1 }, { seed: 1.5 }, { seed: 2 ** 32 }, { seed: '1' }]) assert.throws(() => checkFidelity(atlas, bad), /seed/, JSON.stringify(bad));
  for (const bad of [{ pairs: 0 }, { pairs: 1.5 }, { pairs: 2e6 }, { pairs: '5' }]) assert.throws(() => checkFidelity(atlas, bad), /pairs/, JSON.stringify(bad));
  assert.doesNotThrow(() => checkFidelity(atlas, { seed: 0 }));
  assert.doesNotThrow(() => checkFidelity(atlas, { seed: 2 ** 32 - 1 }));
});

test('the check changes nothing it is given, and the same input gives the same result twice', () => {
  const atlas = randomAtlas(R(77), { n: 60, kind: 'cosine', ties: false });
  const before = { x: atlas.x.slice(), y: atlas.y.slice(), ids: atlas.ids.slice(), d01: atlas.reference.dist(0, 1) };
  const a = checkFidelity(atlas, { k: 4 }), b = checkFidelity(atlas, { k: 4 });
  assert.deepEqual(summarizeCheck(a), summarizeCheck(b));
  assert.deepEqual(a.perPoint.trust, b.perPoint.trust);
  assert.deepEqual([atlas.x, atlas.y, atlas.ids, atlas.reference.dist(0, 1)], [before.x, before.y, before.ids, before.d01]);
});

test('the summary is plain numbers rounded to six decimals, with no arrays, and says whether it is a sample', () => {
  const atlas = randomAtlas(R(14), { n: 100, kind: 'euclidean', ties: false });
  const s = summarizeCheck(checkFidelity(atlas, { k: 5, points: 30 }));
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
  assert.deepEqual(Object.keys(s), ['k', 'points', 'evaluated', 'sampled', 'seed', 'overlap', 'trust', 'continuity', 'baselineOverlap', 'spearman', 'ties', 'reference']);
  assert.deepEqual([s.k, s.points, s.evaluated, s.sampled, s.seed], [5, 100, 30, true, CHECK.seed]);
  for (const key of ['overlap', 'trust', 'continuity']) for (const v of [s[key].mean, s[key].se]) assert.equal(v, Number(v.toFixed(6)));
  assert.equal(s.baselineOverlap, Number((5 / 99).toFixed(6)));
  assert.deepEqual(s.reference, { label: null, metric: 'euclidean', scale: 'none', kind: 'dense', size: s.reference.size });
  const exact = summarizeCheck(checkFidelity(atlas, { k: 5, points: 'all' }));
  assert.equal(exact.sampled, false);
  assert.equal(exact.overlap.se, null);
});

test('the per-point results become columns that colour, filter and summarise like any other, and a name the file already uses is refused', () => {
  const atlas = randomAtlas(R(15), { n: 90, kind: 'euclidean', ties: false });
  const res = checkFidelity(atlas, { k: 5, points: 30 });
  const cols = checkColumns(res);
  assert.deepEqual(cols.map((c) => c.name), [CHECK_COLUMNS.overlap, CHECK_COLUMNS.trust, CHECK_COLUMNS.continuity]);
  assert.deepEqual(cols.map((c) => c.label), ['neighbour overlap, k=5', 'trustworthiness, k=5', 'continuity, k=5']);
  const more = withColumns(atlas, cols);
  assert.equal(more.columns.length, atlas.columns.length + 3);
  assert.equal(atlas.col(CHECK_COLUMNS.overlap), null, 'the atlas it came from is unchanged');
  const c = more.col(CHECK_COLUMNS.overlap);
  assert.deepEqual([c.type, c.label, c.unit, c.categories], ['number', 'neighbour overlap, k=5', null, null]);
  assert.equal(c.values.filter((v) => Number.isNaN(v)).length, 60, 'the 60 points that were not checked have no value');
  assert.notEqual(c.values, res.perPoint.overlap, 'the column is a copy');
  const spec = colorSpec(more, CHECK_COLUMNS.overlap);
  assert.equal(spec.kind, 'number');
  const kept = applyFilters(more, { numbers: { [CHECK_COLUMNS.overlap]: { min: 0.5 } } });
  assert.equal(kept.count, Array.from(c.values).filter((v) => v >= 0.5).length);
  const stats = allStats(more).find((s) => s.name === CHECK_COLUMNS.overlap) || allStats(more)[more.columns.indexOf(c)];
  assert.equal(stats.n, 30);
  assert.equal(stats.missing, 60);
  assert.throws(() => withColumns(more, cols), /already has a column "map_overlap"/);
  assert.throws(() => withColumns(atlas, [{ name: 'q', values: new Float64Array(3) }]), /one value for each of the 90 points/);
  assert.throws(() => withColumns(atlas, [{ name: 'q', values: [1, 2] }]), RangeError);
  const own = atlasOf([0, 1], [0, 1]);
  const named = validateAtlas({ ids: ['a', 'b'], x: [0, 1], y: [0, 1], columns: { map_overlap: { type: 'number', values: [1, 2] } } });
  assert.throws(() => withColumns(buildAtlas(named.doc), [{ name: CHECK_COLUMNS.overlap, values: new Float64Array(2) }]), /already has a column/);
  assert.ok(own);
});

test('the check does not depend on the filters: the points are what they are in the file', () => {
  const atlas = randomAtlas(R(23), { n: 50, kind: 'euclidean', ties: true });
  const before = summarizeCheck(checkFidelity(atlas, { k: 4 }));
  applyFilters(atlas, {});
  assert.deepEqual(summarizeCheck(checkFidelity(atlas, { k: 4 })), before);
  assert.ok(provenance({ ids: ['a', 'b', 'c'], x: [0, 1, 2], y: [0, 1, 0] }), 'sanity');
});

test('the generator gives the same numbers every time and spreads them evenly', () => {
  const g = rng(1), h = rng(1);
  const first = Array.from({ length: 5 }, () => g());
  assert.deepEqual(first, Array.from({ length: 5 }, () => h()));
  assert.ok(first.every((v) => v >= 0 && v < 1));
  const k = rng(123456);
  const bins = new Int32Array(10);
  for (let i = 0; i < 20000; i++) bins[Math.floor(k() * 10)]++;
  assert.ok(Array.from(bins).every((b) => b > 1800 && b < 2200), Array.from(bins).join(' '));
  assert.notDeepEqual(first, Array.from({ length: 5 }, ((q) => () => q())(rng(2))));
  // Pinned: a change of the generator would change every sample ever drawn from a seed. 0.6270739... is the published
  // first output of mulberry32 for the seed 1; the second generator above is the same algorithm written out separately.
  assert.deepEqual(Array.from({ length: 3 }, ((q) => () => Math.floor(q() * 1e6))(rng(1))), [627073, 2735, 527447]);
  for (let seed = 0; seed < 25; seed++) { const a = rng(seed), b = R(seed); for (let i = 0; i < 50; i++) assert.equal(a(), b(), `seed ${seed} draw ${i}`); }
});
