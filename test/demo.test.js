import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generate, SETTINGS } from '../scripts/make-demo.mjs';
import { validateAtlas, buildAtlas, categoryStats, numberStats, colorSpec, SLOTS } from '../src/core.js';
import { checkFidelity, summarizeCheck } from '../src/fidelity.js';

const file = readFileSync(new URL('../demo/atlas.json', import.meta.url), 'utf8');

test('the demo file is exactly what the generator writes: no number in it is typed in', () => {
  assert.equal(file, `${JSON.stringify(generate())}\n`);
});

test('the generator is deterministic, and a different seed gives a different map', () => {
  assert.equal(JSON.stringify(generate()), JSON.stringify(generate()));
  assert.notEqual(JSON.stringify(generate(SETTINGS, 1)), JSON.stringify(generate()));
});

test('the demo is a valid document of the planned size, with nothing the validator would warn about', () => {
  const v = validateAtlas(JSON.parse(file));
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.deepEqual(v.warnings, []);
  const a = buildAtlas(v.doc);
  assert.equal(a.n, SETTINGS.points);
  assert.deepEqual(a.columns.map((c) => c.name), ['score', 'class', 'series', 'penalty', 'size']);
  assert.deepEqual(a.marks.map((m) => [m.name, m.indices.length]), [['measured', SETTINGS.measured], ['proposed', SETTINGS.proposed]]);
});

test('the demo exercises what the page does: missing values, more categories than colours, a skewed column, two marked sets that do not overlap', () => {
  const a = buildAtlas(validateAtlas(JSON.parse(file)).doc);
  const score = numberStats(a.col('score'));
  assert.ok(score.missing / a.n > 0.03 && score.missing / a.n < 0.05, `about 4% of scores are missing, found ${score.missing / a.n}`);
  assert.ok(a.col('series').categories.length > SLOTS, 'more series than colours, so the shared colour is used');
  assert.ok(colorSpec(a, 'series').other > 0);
  const pen = numberStats(a.col('penalty'));
  assert.ok(pen.max > 5 * pen.median, 'a long right tail, so that the percentile colouring matters');
  const clipped = colorSpec(a, 'penalty', { robust: true }).clipped;
  assert.ok(clipped.low > 300 && clipped.low < 500 && clipped.high > 300 && clipped.high < 500, `about 2% of 20,000 points fall outside each end, found ${clipped.low} and ${clipped.high}`);
  assert.ok(numberStats(a.col('size')).missing > 0);
  const measured = new Set(a.marks[0].indices);
  assert.ok(a.marks[1].indices.every((i) => !measured.has(i)), 'a point is not both measured and proposed');
  const hi = a.col('class').categories.indexOf('high');
  assert.ok(a.marks[1].indices.every((i) => a.col('class').codes[i] === hi), 'everything proposed is in the high class');
  const classes = categoryStats(a.col('class'));
  assert.ok(classes.counts.every((c) => c.n > 1000));
});

test('the class is cut from the score at the stated thresholds', () => {
  const a = buildAtlas(validateAtlas(JSON.parse(file)).doc);
  const { high, moderate } = SETTINGS.scoreCuts;
  const cls = a.col('class');
  for (let i = 0; i < a.n; i++) {
    const s = a.col('score').values[i];
    const want = Number.isNaN(s) ? -1 : cls.categories.indexOf(s >= high ? 'high' : s >= moderate ? 'moderate' : 'low');
    assert.equal(cls.codes[i], want, `point ${i}`);
  }
});

test('the coordinates have at most three decimals and all lie in a window of the planned size', () => {
  const d = JSON.parse(file);
  for (const v of [...d.x, ...d.y]) {
    assert.ok(Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, String(v));
    assert.ok(Math.abs(v) < SETTINGS.extent + 15);
  }
  assert.deepEqual(d.ids.slice(0, 2), ['P00001', 'P00002']);
  assert.equal(d.ids.at(-1), 'P20000');
});

test('the demo says in its title that it is synthetic, and holds no structure and no name of a compound', () => {
  const d = JSON.parse(file);
  assert.match(d.title, /synthetic/i);
  assert.doesNotMatch(file, /smiles|inchi|chembl|drugbank/i);
  assert.ok(d.ids.every((id) => /^P\d{5}$/.test(id)));
});

test('the demo carries an original space of six synthetic numbers for each point, and the map keeps some of the neighbours and not all', () => {
  const d = JSON.parse(file);
  assert.equal(d.reference.metric, 'euclidean');
  assert.equal(d.reference.features.length, d.ids.length);
  assert.ok(d.reference.features.every((row) => row.length === 6));
  assert.match(d.reference.label, /synthetic/);
  const a = buildAtlas(validateAtlas(d).doc);
  // every point, so that the numbers are exact: the same on every machine, since nothing is random but the seed of the demo
  const all = checkFidelity(a, { points: 'all' });
  const sum = summarizeCheck(all);
  assert.equal(sum.sampled, false);
  assert.equal(sum.evaluated, a.n);
  assert.equal(sum.overlap.se, null);
  assert.ok(sum.overlap.mean > 0.55 && sum.overlap.mean < 0.7, `overlap ${sum.overlap.mean}`);
  assert.ok(sum.overlap.mean > 100 * sum.baselineOverlap, 'far above a shuffled map');
  assert.ok(sum.trust.mean > 0.99 && sum.continuity.mean > 0.99, 'displaced neighbours stay near in rank, so the rank measures are close to one');
  // the clusters differ: the noise of the original space was scaled for each series, and the check sees it
  const by = new Map();
  const series = a.col('series');
  for (let i = 0; i < a.n; i++) { const c = series.categories[series.codes[i]]; if (!by.has(c)) by.set(c, []); by.get(c).push(all.perPoint.overlap[i]); }
  const means = [...by.values()].map((v) => v.reduce((x, y) => x + y, 0) / v.length);
  assert.ok(Math.max(...means) - Math.min(...means) > 0.3, 'the series are not alike');
  // a sample says the same, within its stated error
  const part = summarizeCheck(checkFidelity(a, { points: 2000 }));
  assert.equal(part.sampled, true);
  assert.ok(Math.abs(part.overlap.mean - sum.overlap.mean) < 3.5 * part.overlap.se, `sample ${part.overlap.mean} \u00b1 ${part.overlap.se} against ${sum.overlap.mean}`);
});
