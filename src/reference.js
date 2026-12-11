/*!
 * chemspace-atlas, the original space. The data a map was made from (a row of numbers for each point, or the set of bits that
 * are on in a fingerprint) and the distances between points in that space. Nothing here knows about the map. No DOM. MIT licence.
 *
 * Every distance is worked out in one fixed order of operations, so the same file gives the same distances in Node and in the
 * browser, and dist(i, j) and distancesFrom(i, out)[j] are the same number.
 */

/**
 * Compile a checked `reference` (see validateAtlas) for n points into { kind, metric, scale, label, size, cost, dist,
 * distancesFrom, empty }:
 *   dist(i, j)              the distance between points i and j
 *   distancesFrom(i, out)   fills out[l] (a Float64Array of n) with the distance from i to every point l; out[i] is 0
 *   size                    numbers in a row (dense) or the width of the fingerprint (bits)
 *   cost                    a count of operations for one distance, for planning how many points can be checked
 *   empty                   points with no bit on (bits only)
 */
export function buildReference(ref, n) {
  return ref.bits ? bitsReference(ref, n) : denseReference(ref, n);
}

function denseReference(ref, n) {
  const d = ref.features[0].length;
  const data = new Float64Array(n * d);
  for (let i = 0; i < n; i++) { const row = ref.features[i]; for (let j = 0; j < d; j++) data[i * d + j] = row[j]; }
  if (ref.scale === 'standardize') {
    // population standard deviation; a feature that is the same everywhere contributes nothing
    for (let j = 0; j < d; j++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += data[i * d + j];
      const mean = s / n;
      let q = 0;
      for (let i = 0; i < n; i++) { const t = data[i * d + j] - mean; q += t * t; }
      const sd = Math.sqrt(q / n);
      for (let i = 0; i < n; i++) data[i * d + j] = sd > 0 ? (data[i * d + j] - mean) / sd : 0;
    }
  }
  if (ref.metric === 'cosine') {
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < d; j++) s += data[i * d + j] * data[i * d + j];
      const norm = Math.sqrt(s);
      for (let j = 0; j < d; j++) data[i * d + j] /= norm;
    }
  }
  const metric = ref.metric;
  const pair = (a, b) => {
    const ia = a * d, ib = b * d;
    let s = 0;
    if (metric === 'euclidean') { for (let j = 0; j < d; j++) { const t = data[ia + j] - data[ib + j]; s += t * t; } return Math.sqrt(s); }
    if (metric === 'manhattan') { for (let j = 0; j < d; j++) { const t = data[ia + j] - data[ib + j]; s += t < 0 ? -t : t; } return s; }
    for (let j = 0; j < d; j++) s += data[ia + j] * data[ib + j];
    const v = 1 - s;
    return v > 0 ? v : 0;
  };
  const from = (i, out) => {
    for (let l = 0; l < n; l++) out[l] = pair(i, l);
    out[i] = 0;
  };
  return { kind: 'dense', metric, scale: ref.scale, label: ref.label, size: d, cost: d + 2, dist: (i, j) => (i === j ? 0 : pair(i, j)), distancesFrom: from, empty: 0 };
}

function bitsReference(ref, n) {
  const width = ref.width;
  const offsets = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) offsets[i + 1] = offsets[i] + ref.bits[i].length;
  const items = new Int32Array(offsets[n]);
  let empty = 0;
  for (let i = 0; i < n; i++) { const row = ref.bits[i]; if (row.length === 0) empty++; for (let p = 0; p < row.length; p++) items[offsets[i] + p] = row[p]; }
  const mark = new Uint8Array(width);
  const against = (i, l) => {
    let inter = 0;
    for (let p = offsets[l]; p < offsets[l + 1]; p++) inter += mark[items[p]];
    const union = (offsets[i + 1] - offsets[i]) + (offsets[l + 1] - offsets[l]) - inter;
    return union === 0 ? 0 : 1 - inter / union; // two fingerprints with no bit on are the same fingerprint
  };
  const setMark = (i, v) => { for (let p = offsets[i]; p < offsets[i + 1]; p++) mark[items[p]] = v; };
  const from = (i, out) => {
    setMark(i, 1);
    for (let l = 0; l < n; l++) out[l] = against(i, l);
    setMark(i, 0);
    out[i] = 0;
  };
  const dist = (i, j) => {
    if (i === j) return 0;
    setMark(i, 1);
    const v = against(i, j);
    setMark(i, 0);
    return v;
  };
  return { kind: 'bits', metric: ref.metric, scale: null, label: ref.label, size: width, cost: 2 * (offsets[n] / n) + 4, dist, distancesFrom: from, empty };
}
