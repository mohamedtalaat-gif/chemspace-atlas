/*!
 * chemspace-atlas, the map check. How well do the positions on the map keep the neighbours of the original space? Everything
 * here compares two orderings of the other points for a point: by distance in the original space (atlas.reference) and by
 * distance on the map. No DOM, nothing imported. MIT licence.
 *
 * Both orderings are by distance and then by position in the file, so equally far points never make a result depend on
 * anything but the file. The numbers are exact for the points that are checked. When there are too many points to check
 * all of them in the time allowed, a sample is checked (drawn with a seeded generator), and the result says so and gives
 * the standard error of each mean.
 */

export const CHECK = Object.freeze({ k: 10, maxK: 50, pairs: 20000, seed: 1, budget: 3e9, minPoints: 100, maxPairs: 1e6 });
export const CHECK_COLUMNS = Object.freeze({ overlap: 'map_overlap', trust: 'map_trust', continuity: 'map_continuity' });

const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** A seeded generator of numbers in [0, 1) (mulberry32): the same seed gives the same numbers in every engine. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** m distinct points out of n, ascending, drawn with the seed (all of them, without drawing, when m is n). */
export function samplePoints(n, m, seed = CHECK.seed) {
  if (!isInt(n, 1, 2 ** 31 - 1) || !isInt(m, 1, n)) throw new RangeError('the sample must have between 1 and n points');
  const all = new Int32Array(n);
  for (let i = 0; i < n; i++) all[i] = i;
  if (m === n) return all;
  const r = rng(seed);
  for (let i = 0; i < m; i++) { // a partial shuffle: the first m places are final after m steps
    const j = i + Math.floor(r() * (n - i));
    const t = all[i]; all[i] = all[j]; all[j] = t;
  }
  return all.slice(0, m).sort();
}

/**
 * Pairs of different points: every pair once when there are no more than `count` of them, otherwise `count` pairs drawn at
 * random (a pair may come up twice). Returns { a, b, exact }.
 */
export function samplePairs(n, count = CHECK.pairs, seed = CHECK.seed) {
  if (!isInt(n, 2, 2 ** 31 - 1) || !isInt(count, 1, CHECK.maxPairs)) throw new RangeError(`pairs: needs at least 2 points and a count from 1 to ${CHECK.maxPairs}`);
  const total = (n * (n - 1)) / 2;
  if (total <= count) {
    const a = new Int32Array(total), b = new Int32Array(total);
    let p = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { a[p] = i; b[p] = j; p++; }
    return { a, b, exact: true };
  }
  const r = rng(seed ^ 0x9e3779b9);
  const a = new Int32Array(count), b = new Int32Array(count);
  for (let p = 0; p < count; p++) {
    const i = Math.floor(r() * n);
    let j = Math.floor(r() * (n - 1));
    if (j >= i) j++;
    a[p] = i; b[p] = j;
  }
  return { a, b, exact: false };
}

/**
 * What the check would do for this atlas: { available, reason?, k, n, points, all, stepsPerPoint, steps }. The number of
 * points checked is what fits in `budget` steps (a step is one turn of the inner loop of a distance), at least
 * CHECK.minPoints, at most all; `points` (a number or 'all') overrides it.
 */
export function checkPlan(atlas, options = {}) {
  const { k = CHECK.k, budget = CHECK.budget, points = null } = options;
  if (!isInt(k, 1, CHECK.maxK)) throw new RangeError(`k must be a whole number from 1 to ${CHECK.maxK}`);
  if (!(typeof budget === 'number' && budget > 0 && Number.isFinite(budget))) throw new RangeError('the budget must be a positive number');
  const n = atlas.n;
  if (!atlas.reference) return { available: false, reason: 'the file has no original space (no "reference")', k, n };
  if (2 * k >= n) return { available: false, reason: `with k = ${k} the check needs more than ${2 * k} points`, k, n };
  const stepsPerPoint = n * (atlas.reference.cost + 8 + 2 * k);
  let m;
  if (points === null || points === undefined) m = Math.max(Math.min(n, CHECK.minPoints), Math.min(n, Math.floor(budget / stepsPerPoint)));
  else if (points === 'all') m = n;
  else if (isInt(points, 1, n)) m = points;
  else throw new RangeError(`points must be "all" or a whole number from 1 to ${n}`);
  return { available: true, k, n, points: m, all: m === n, stepsPerPoint, steps: m * stepsPerPoint };
}

// ---- the two orderings ---------------------------------------------------------------------------------------------

/** The `size` smallest d[l] (l not `skip`), ascending by (d, l), into out; returns how many were found. */
function smallest(d, n, skip, size, out) {
  let have = 0;
  for (let l = 0; l < n; l++) {
    if (l === skip) continue;
    const v = d[l];
    if (have === size && v >= d[out[size - 1]]) continue; // l is later than every member, so an equal distance loses
    let at = have === size ? size - 1 : have;
    while (at > 0 && d[out[at - 1]] > v) { out[at] = out[at - 1]; at--; }
    out[at] = l;
    if (have < size) have++;
  }
  return have;
}

/** The rank (1 is the nearest) of point j among the points other than `skip`, ordered by (d, index). */
function rankOf(d, n, skip, j) {
  const dj = d[j];
  let r = 1;
  for (let l = 0; l < n; l++) {
    if (l === skip || l === j) continue;
    const v = d[l];
    if (v < dj || (v === dj && l < j)) r++;
  }
  return r;
}

function makeContext(atlas, k) {
  const n = atlas.n;
  return {
    n, k, x: atlas.x, y: atlas.y, ref: atlas.reference, ids: atlas.ids,
    dRef: new Float64Array(n), dMap: new Float64Array(n),
    A: new Int32Array(k + 1), B: new Int32Array(k + 1),
    stampA: new Int32Array(n), stampB: new Int32Array(n), tick: 0,
  };
}

/** Fills dRef and dMap (distances from point i) and A, B (its k+1 nearest in the original space and on the map). */
function neighbourhoods(ctx, i) {
  const { n, k, x, y, ref, dRef, dMap, A, B } = ctx;
  ref.distancesFrom(i, dRef);
  const xi = x[i], yi = y[i];
  for (let l = 0; l < n; l++) { const dx = x[l] - xi, dy = y[l] - yi; dMap[l] = Math.sqrt(dx * dx + dy * dy); }
  smallest(dRef, n, i, k + 1, A);
  smallest(dMap, n, i, k + 1, B);
  // The (k+1)th is only looked at to see whether the edge of the neighbourhood was a tie that the file order decided.
  return { tiedRef: dRef[A[k]] === dRef[A[k - 1]], tiedMap: dMap[B[k]] === dMap[B[k - 1]] };
}

function evaluate(ctx, i) {
  const t = neighbourhoods(ctx, i);
  const { n, k, A, B, dRef, dMap, stampA, stampB } = ctx;
  const mark = ++ctx.tick;
  for (let p = 0; p < k; p++) { stampA[A[p]] = mark; stampB[B[p]] = mark; }
  let hits = 0, penTrust = 0, penCont = 0;
  for (let p = 0; p < k; p++) {
    const onMap = B[p];
    if (stampA[onMap] === mark) hits++; else penTrust += rankOf(dRef, n, i, onMap) - k; // a false neighbour, as far down the original list as it was
    const inOriginal = A[p];
    if (stampB[inOriginal] !== mark) penCont += rankOf(dMap, n, i, inOriginal) - k; // a lost neighbour, as far down the map list as it fell
  }
  const share = 2 / (k * (2 * n - 3 * k - 1)); // the worst possible penalty for one point is 1 / share
  return { overlap: hits / k, trust: 1 - share * penTrust, continuity: 1 - share * penCont, tiedRef: t.tiedRef, tiedMap: t.tiedMap };
}

// ---- rank correlation ----------------------------------------------------------------------------------------------

function midRanks(v) {
  const m = v.length;
  const order = new Uint32Array(m);
  for (let i = 0; i < m; i++) order[i] = i;
  order.sort((p, q) => (v[p] < v[q] ? -1 : v[p] > v[q] ? 1 : p - q));
  const ranks = new Float64Array(m);
  for (let s = 0; s < m;) {
    let e = s;
    while (e + 1 < m && v[order[e + 1]] === v[order[s]]) e++;
    const mid = (s + e) / 2 + 1;
    for (let q = s; q <= e; q++) ranks[order[q]] = mid;
    s = e + 1;
  }
  return ranks;
}

/** Spearman's rank correlation (mean ranks for ties), or null when it is not defined (fewer than 3 pairs, or one side constant). */
export function spearman(a, b) {
  const m = a.length;
  if (m !== b.length) throw new RangeError('the two lists must be of the same length');
  if (m < 3) return null;
  const ra = midRanks(a), rb = midRanks(b);
  const mean = (m + 1) / 2;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < m; i++) { const u = ra[i] - mean, w = rb[i] - mean; sab += u * w; saa += u * u; sbb += w * w; }
  if (!(saa > 0) || !(sbb > 0)) return null;
  return sab / Math.sqrt(saa * sbb);
}

// ---- the check -----------------------------------------------------------------------------------------------------

function meanAndError(values, n) {
  const m = values.length;
  let s = 0;
  for (let i = 0; i < m; i++) s += values[i];
  const mean = s / m;
  if (m === n || m < 2) return { mean, se: null }; // every point was checked: the mean is exact, not an estimate
  let q = 0;
  for (let i = 0; i < m; i++) { const t = values[i] - mean; q += t * t; }
  const variance = q / (m - 1);
  return { mean, se: Math.sqrt(((1 - m / n) * variance) / m) };
}

/**
 * A check that can be run in slices, so that a page stays responsive: step(count) checks up to `count` more points,
 * result() gives the outcome once done. Options: k, points ('all' or a number), budget, seed, pairs.
 */
export function fidelityRunner(atlas, options = {}) {
  const plan = checkPlan(atlas, options);
  if (!plan.available) throw new RangeError(plan.reason);
  const seed = options.seed ?? CHECK.seed;
  if (!isInt(seed, 0, 2 ** 32 - 1)) throw new RangeError('the seed must be a whole number from 0 to 4294967295');
  const pairCount = options.pairs ?? CHECK.pairs;
  if (!isInt(pairCount, 1, CHECK.maxPairs)) throw new RangeError(`pairs must be a whole number from 1 to ${CHECK.maxPairs}`);
  const { n, k } = plan;
  const chosen = samplePoints(n, plan.points, seed);
  const ctx = makeContext(atlas, k);
  const perPoint = { overlap: new Float64Array(n).fill(NaN), trust: new Float64Array(n).fill(NaN), continuity: new Float64Array(n).fill(NaN) };
  const ov = new Float64Array(chosen.length), tr = new Float64Array(chosen.length), co = new Float64Array(chosen.length);
  let next = 0, tiedRef = 0, tiedMap = 0, cached = null;
  return {
    plan, seed,
    get done() { return next >= chosen.length; },
    progress: () => ({ done: next, total: chosen.length }),
    step(count = Infinity) {
      const end = count >= chosen.length - next ? chosen.length : next + Math.max(0, Math.floor(count));
      for (; next < end; next++) {
        const i = chosen[next];
        const e = evaluate(ctx, i);
        perPoint.overlap[i] = e.overlap; perPoint.trust[i] = e.trust; perPoint.continuity[i] = e.continuity;
        ov[next] = e.overlap; tr[next] = e.trust; co[next] = e.continuity;
        if (e.tiedRef) tiedRef++;
        if (e.tiedMap) tiedMap++;
      }
      return next;
    },
    result() {
      if (next < chosen.length) throw new RangeError('the check is not finished');
      if (cached) return cached;
      const ref = atlas.reference;
      const pairs = samplePairs(n, pairCount, seed);
      const dr = new Float64Array(pairs.a.length), dm = new Float64Array(pairs.a.length);
      for (let p = 0; p < pairs.a.length; p++) {
        const i = pairs.a[p], j = pairs.b[p];
        dr[p] = ref.dist(i, j);
        const dx = atlas.x[i] - atlas.x[j], dy = atlas.y[i] - atlas.y[j];
        dm[p] = Math.sqrt(dx * dx + dy * dy);
      }
      cached = {
        k, n, evaluated: chosen.length, sampled: chosen.length < n, seed,
        overlap: meanAndError(ov, n), trust: meanAndError(tr, n), continuity: meanAndError(co, n),
        baseline: { overlap: k / (n - 1) },
        spearman: { rho: spearman(dr, dm), pairs: pairs.a.length, exact: pairs.exact, seed },
        ties: { original: tiedRef, map: tiedMap },
        reference: { label: ref.label, metric: ref.metric, scale: ref.scale, kind: ref.kind, size: ref.size },
        points: chosen, perPoint,
      };
      return cached;
    },
  };
}

/** Run the whole check at once (see fidelityRunner for the options). */
export function checkFidelity(atlas, options = {}) {
  const run = fidelityRunner(atlas, options);
  run.step(Infinity);
  return run.result();
}

const round6 = (v) => (v === null || v === undefined ? null : Number(v.toFixed(6)));
/** The numbers of a result without the per-point arrays, rounded to 6 decimals, for the record. */
export function summarizeCheck(r) {
  const m = (o) => ({ mean: round6(o.mean), se: round6(o.se) });
  return {
    k: r.k, points: r.n, evaluated: r.evaluated, sampled: r.sampled, seed: r.seed,
    overlap: m(r.overlap), trust: m(r.trust), continuity: m(r.continuity),
    baselineOverlap: round6(r.baseline.overlap),
    spearman: { rho: round6(r.spearman.rho), pairs: r.spearman.pairs, exact: r.spearman.exact },
    ties: { original: r.ties.original, map: r.ties.map },
    reference: { label: r.reference.label, metric: r.reference.metric, scale: r.reference.scale, kind: r.reference.kind, size: r.reference.size },
  };
}

/** The per-point results as columns for withColumns: NaN (no value) for a point that was not checked. */
export function checkColumns(r) {
  return [
    { name: CHECK_COLUMNS.overlap, label: `neighbour overlap, k=${r.k}`, unit: null, values: r.perPoint.overlap.slice() },
    { name: CHECK_COLUMNS.trust, label: `trustworthiness, k=${r.k}`, unit: null, values: r.perPoint.trust.slice() },
    { name: CHECK_COLUMNS.continuity, label: `continuity, k=${r.k}`, unit: null, values: r.perPoint.continuity.slice() },
  ];
}

/**
 * One point against both spaces: its k nearest in the original space and its k nearest on the map, each with its distance in
 * both spaces and its rank in the other ordering. { index, id, k, original, map, shared, overlap, ties }.
 */
export function comparePoint(atlas, index, k = CHECK.k) {
  const plan = checkPlan(atlas, { k });
  if (!plan.available) throw new RangeError(plan.reason);
  if (!isInt(index, 0, atlas.n - 1)) throw new RangeError('that is not a point of the map');
  const ctx = makeContext(atlas, k);
  const t = neighbourhoods(ctx, index);
  const { n, A, B, dRef, dMap, stampA, stampB } = ctx;
  const mark = ++ctx.tick;
  for (let p = 0; p < k; p++) { stampA[A[p]] = mark; stampB[B[p]] = mark; }
  const original = [], map = [];
  let shared = 0;
  for (let p = 0; p < k; p++) {
    const a = A[p], b = B[p];
    original.push({ index: a, id: atlas.ids[a], reference: dRef[a], map: dMap[a], rank: rankOf(dMap, n, index, a), shared: stampB[a] === mark });
    map.push({ index: b, id: atlas.ids[b], reference: dRef[b], map: dMap[b], rank: rankOf(dRef, n, index, b), shared: stampA[b] === mark });
    if (stampA[b] === mark) shared++;
  }
  return { index, id: atlas.ids[index], k, original, map, shared, overlap: shared / k, ties: { original: t.tiedRef, map: t.tiedMap } };
}
