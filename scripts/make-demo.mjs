/**
 * Makes demo/atlas.json: a synthetic map of 20,000 points. It stands in for the two-dimensional embedding of a compound
 * library, and holds nothing that belongs to anybody. Nothing in the file is typed in; every value comes from this script and
 * the seed below.
 *
 *   Twelve clusters, each a rotated Gaussian blob with its own size, weight and orientation, plus a thin scatter of background
 *   points; the "series" of a point is its cluster (the scatter takes the nearest one). A numeric "score" that varies smoothly
 *   over the map, with a cluster offset and noise, a "class" cut from it, a skewed non-negative "penalty", a log-normal "size",
 *   and some values missing. Two marked sets are drawn at random: points assayed, and points proposed (from the high class).
 *
 *   The original space of the map is six numbers for each point, made after everything above from a second generator, so that
 *   the columns and positions do not depend on it: the two map coordinates, a hidden coordinate that belongs to the series
 *   (the background points get one of their own at random) and three numbers of noise, more of it for some series than for
 *   others. The map therefore keeps the neighbours of some points well, of others badly, and of the background points hardly
 *   at all, which is what the check on the page is for.
 *
 *   node scripts/make-demo.mjs        writes demo/atlas.json
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SEED = 20261211;
export const SETTINGS = Object.freeze({
  points: 20000, clusters: 12, scatterShare: 0.04, extent: 16, minCentreDistance: 6,
  scoreNoise: 0.45, scoreCuts: { high: 1.2, moderate: -0.4 }, missing: { score: 0.04, size: 0.08 },
  measured: 150, proposed: 30, decimals: 3,
  reference: { hidden: 3, hiddenNoise: 0.05, noise: 0.08, noiseSpread: [0.4, 2], noiseNumbers: 3, decimals: 2 },
});

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generate(S = SETTINGS, seed = SEED) {
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const round = (v) => Number(v.toFixed(S.decimals));
  const rf = rng((seed ^ 0x5eed5eed) >>> 0); // the original space has a generator of its own
  const gaussF = () => Math.sqrt(-2 * Math.log(1 - rf())) * Math.cos(2 * Math.PI * rf());
  const roundF = (v) => Number(v.toFixed(S.reference.decimals));

  // cluster centres, kept apart
  const centres = [];
  for (let tries = 0; centres.length < S.clusters && tries < 10000; tries++) {
    const c = [(r() * 2 - 1) * S.extent, (r() * 2 - 1) * S.extent];
    if (centres.every((o) => Math.hypot(o[0] - c[0], o[1] - c[1]) >= S.minCentreDistance)) centres.push(c);
  }
  const clusters = centres.map((c, k) => ({
    cx: c[0], cy: c[1], s1: 0.7 + r() * 1.4, s2: 0.4 + r() * 0.9, angle: r() * Math.PI, weight: 0.5 + r(), offset: (r() - 0.5) * 2.4, name: `S${String(k + 1).padStart(2, '0')}`,
  }));
  for (const c of clusters) {
    c.hidden = (rf() * 2 - 1) * S.reference.hidden;
    c.noiseScale = S.reference.noiseSpread[0] + rf() * (S.reference.noiseSpread[1] - S.reference.noiseSpread[0]); // some series are described more cleanly than others
  }
  const totalWeight = clusters.reduce((s, c) => s + c.weight, 0);

  const ids = [], x = [], y = [], score = [], size = [], penalty = [], series = [], features = [];
  const nScatter = Math.round(S.points * S.scatterShare), nBlob = S.points - nScatter;
  const pick = () => { let u = r() * totalWeight; for (const c of clusters) { u -= c.weight; if (u <= 0) return c; } return clusters[clusters.length - 1]; };
  const points = [];
  for (let i = 0; i < nBlob; i++) {
    const c = pick(), a = gauss() * c.s1, b = gauss() * c.s2;
    points.push({ x: c.cx + a * Math.cos(c.angle) - b * Math.sin(c.angle), y: c.cy + a * Math.sin(c.angle) + b * Math.cos(c.angle), c });
  }
  for (let i = 0; i < nScatter; i++) {
    const px = (r() * 2 - 1) * (S.extent + 3), py = (r() * 2 - 1) * (S.extent + 3);
    let best = clusters[0], bd = Infinity;
    for (const c of clusters) { const d = Math.hypot(c.cx - px, c.cy - py); if (d < bd) { bd = d; best = c; } }
    points.push({ x: px, y: py, c: best, scatter: true });
  }
  // a fixed shuffle, so that the order of the file does not follow the clusters
  for (let i = points.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [points[i], points[j]] = [points[j], points[i]]; }

  points.forEach((p, i) => {
    ids.push(`P${String(i + 1).padStart(5, '0')}`);
    x.push(round(p.x)); y.push(round(p.y));
    const s = 2.0 * Math.sin(p.x / 5.5) + 1.4 * Math.cos(p.y / 4.5) + p.c.offset + gauss() * S.scoreNoise;
    score.push(r() < S.missing.score ? null : round(s));
    size.push(r() < S.missing.size ? null : round(Math.exp(4 + 0.35 * gauss())));
    penalty.push(round(-Math.log(1 - r()) * 0.8 * (1 + Math.abs(Math.cos(p.x / 7)))));
    series.push(p.c.name);
    const hidden = p.scatter ? (rf() * 2 - 1) * S.reference.hidden : p.c.hidden;
    const row = [roundF(p.x), roundF(p.y), roundF(hidden + S.reference.hiddenNoise * gaussF())];
    for (let q = 0; q < S.reference.noiseNumbers; q++) row.push(roundF(S.reference.noise * (p.scatter ? 1 : p.c.noiseScale) * gaussF()));
    features.push(row);
  });
  const klass = score.map((s) => (s === null ? null : s >= S.scoreCuts.high ? 'high' : s >= S.scoreCuts.moderate ? 'moderate' : 'low'));

  const order = ids.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const measured = order.slice(0, S.measured).sort((a, b) => a - b).map((i) => ids[i]);
  const taken = new Set(measured);
  const proposed = order.filter((i) => klass[i] === 'high' && !taken.has(ids[i])).slice(0, S.proposed).sort((a, b) => a - b).map((i) => ids[i]);

  return {
    title: 'A synthetic map of 20,000 points',
    axes: ['embedding 1', 'embedding 2'],
    ids, x, y,
    columns: {
      score: { type: 'number', label: 'score', unit: 'a.u.', values: score },
      class: { type: 'category', label: 'class', categories: ['high', 'moderate', 'low'], values: klass },
      series: { type: 'category', label: 'series', categories: clusters.map((c) => c.name), values: series },
      penalty: { type: 'number', label: 'penalty', values: penalty },
      size: { type: 'number', label: 'size', unit: 'a.u.', values: size },
    },
    marks: { measured: { label: 'measured', ids: measured }, proposed: { label: 'proposed', ids: proposed } },
    reference: { label: 'six synthetic numbers for each point', metric: 'euclidean', features },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../demo/atlas.json', import.meta.url);
  writeFileSync(out, `${JSON.stringify(generate())}\n`);
  console.log(`wrote ${fileURLToPath(out)}`);
}
