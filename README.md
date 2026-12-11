# chemspace-atlas

A web component that draws a two-dimensional map of points on a canvas, 200,000 of them at most, and gives the controls to read it: colour by a number or a category, filters on any column, a lasso, marked sets, the nearest points to a position, and a summary of whatever is selected set beside the same summary of all points. When the file also carries the space the points were embedded from (descriptors, or fingerprints), the page checks the map against it: for each point, how many of its nearest points in that space are still its nearest on the map. I wrote it to look at a library of compounds laid out by an embedding, from the coordinates and the columns that were written down, without a second model standing between the reader and the file.

```html
<chemspace-atlas src="atlas.json" color="score"></chemspace-atlas>

<script type="module" src="https://cdn.jsdelivr.net/gh/mohamedtalaat-gif/chemspace-atlas@1.1.0/src/chemspace-atlas.js"></script>
```

The demo in `demo/` shows a synthetic map (see Data and credits). It must be served over HTTP, because modules and `fetch` do not work from `file://`:

```bash
python3 -m http.server 8000   # then open http://localhost:8000/demo/
```

## What is shown

Nothing is embedded, fitted or predicted by the page. The positions are the ones in the file. The page checks the file, draws the points, computes summaries and, when the file carries the original space, measures how far the map keeps the neighbours of that space (see "Checking the map against the original space").

- **The map.** One square per point, positioned by the file's `x` and `y`, with one scale for both axes so that a circle of equal distance stays a circle. The view starts fitted to the whole extent. Axes, grid and the names of the axes are drawn from the document.
- **Colour.** By a number column, in 64 equal steps from its smallest to its largest value, or from its 2nd to its 98th percentile when the box under "Colour by" is ticked (the legend then says how many points lie beyond each end; they are drawn in the end step). By a category column, the first eight categories get a colour each (the Okabe and Ito set, chosen to stay apart for the common kinds of colour-blindness) and every further category shares one grey, named in the legend with its count. A point without a value has its own colour and is counted in the legend.
- **Filters.** Under "Filters": a lowest and a highest value for each number column, ends included, and a tick for each category of each category column. A point without a value passes a filter on that column only if "keep points without a value" is ticked. A point that fails a filter is drawn faintly (or not at all, if you untick the box above the map), and cannot be reached by a click, the lasso, the nearest points of a query or the keyboard.
- **Marked sets.** A mark is a named list of points of the file (for instance the compounds that were measured, and the ones proposed next). Each mark has its own shape and colour, drawn over the points, and a tick box to hide it. The number beside it counts how many of its points pass the filters.
- **Selection.** A click takes the point nearest to the pointer within 12 pixels; Shift-click toggles it, Alt-click removes it, a click on empty space clears the selection. In Lasso mode, drag round the points; Shift adds, Alt removes. Under the map, the selection is summarised column by column beside all points: for a number column the median, the middle half and the range; for a category column the three most frequent categories with their share; and the number of points without a value. The centre of the selection is the mean of its positions on the map, and nothing more.
- **Query.** A position given as two numbers (or the centre of the selection) is drawn as a star, with a dashed line to each of its ten nearest points that pass the filters, listed with their distance and their value in the colour column. The distance is the distance on the map. It is not a distance between the compounds; for that, give the file an original space and run the check, which compares the two.
- **Check against the original space.** With a `reference` in the file, the panel "Check the map against the original space" measures, for a number of points you choose, how many of the nearest points in the original space are among the nearest on the map, and two measures of the same kind that weigh how far a wrong neighbour was. Each point gets the three values as columns, so the map can be coloured by them and filtered on them. With one point selected, the panel and the map put its nearest points in the original space beside its nearest on the map.
- **Keyboard.** With the map focused, an arrow key moves to the nearest visible point within 60 degrees of that direction, Enter or Space toggles that point in the selection, Shift with an arrow pans, `+` and `-` zoom, `0` shows everything, Escape clears the selection. The point under the pointer or the keyboard is described in a line under the map, which is announced to screen readers.
- **Zoom and pan.** Drag to pan in Move mode, Ctrl or Cmd with the wheel (or a pinch on a trackpad) to zoom about the pointer, double-click to zoom in, the buttons `+`, `-` and "Show all". The zoom stops at half of the fitted scale and at 5,000 times it.

## Attributes

| Attribute | Meaning | Default |
|---|---|---|
| `src` | URL of a JSON document (see below) | none |
| `color` | Name of the column to colour by; empty for no colour | the first number column, else the first column |
| `size` | Side of a point in pixels, 1 to 8 | 2.5 |
| `tool` | `move` or `lasso` | `move` |
| `theme` | `light` for a light card; dark is the default | dark |

An attribute that is not valid (a `size` outside the range, a `tool` that is none of the two, a `color` that is not a column of the file) is reported above the map together with what is shown instead. Nothing is substituted silently.

The card, its text and its borders take their colours and font from custom properties: `--ca-bg`, `--ca-text`, `--ca-muted`, `--ca-rule`, `--ca-accent`, `--ca-error`, `--ca-font`. The points, the marks and the legend are drawn on a canvas and follow the `theme` attribute instead. The picture carries a sentence that says what it shows, and everything that can be read from the picture can be read as text under it.

## The document

A map is a set of columns of equal length, one entry for each point:

```json
{
  "title": "My map",
  "axes": ["embedding 1", "embedding 2"],
  "ids": ["C0001", "C0002", "C0003"],
  "x": [0.12, -1.4, 3.05],
  "y": [2.2, 0.7, -0.9],
  "columns": {
    "score": { "type": "number", "label": "score", "unit": "a.u.", "values": [1.2, null, 0.4] },
    "class": { "type": "category", "categories": ["high", "low"], "values": ["high", "low", null] }
  },
  "marks": {
    "measured": { "label": "measured", "ids": ["C0002"] }
  }
}
```

`ids` are the names of the points, text without spaces at its ends and without control characters, unique. `x` and `y` are finite numbers no larger than 1e9 in size. A column is a `number` or a `category` column; a point without a value has `null` there. `categories` fixes the order of the legend; without it the categories are sorted by name. `label` and `unit` are optional, and a column without a label is called by its name. A mark lists ids of the file, each once. Names of columns and marks start with a letter and hold letters, digits and `_ . : -`, up to 60 characters, and are not words such as `constructor` or `toString`.

The file is checked when it loads and the first three problems of each list are printed above the map, with the list, the position and the reason. A document with a problem is refused whole: the map is not drawn from a part of it. Nothing is repaired. Text given where a number belongs, an infinite number, a value larger than 1e9 in size, an id with spaces at its ends, a repeated id, a list of the wrong length, a field the format does not know, a category that is not in `categories` and a mark on an id that is not on the map are each refused. The limits are 200,000 points, 50 columns, 5,000,000 values in all, 50 categories in a column, 8 marks and 200 characters in any text, and for the original space (below) 1,000 numbers for each point, 5,000,000 numbers or 10,000,000 bits that are on in all, and fingerprints up to 65,536 bits wide; a file over a limit is refused, not cut. The list of problems stops at the first 100 and says so.

### From a table

`src/core.js` can build the document from CSV text, by the names of the columns of the table:

```js
import { atlasFromCsv, validateAtlas } from 'chemspace-atlas/core';

const doc = atlasFromCsv(csvText, {
  id: 'compound_id', x: 'umap_1', y: 'umap_2', title: 'Library', axes: ['UMAP 1', 'UMAP 2'],
  numbers: [{ column: 'predicted_kpuu', name: 'kpuu', label: 'predicted Kp,uu' }],
  categories: [{ column: 'class', categories: ['high', 'moderate', 'low'] }],
  marks: [{ column: 'status', equals: 'measured', name: 'measured' }],
});
const { ok, errors } = validateAtlas(doc);
```

The original space can be read from the same table: `reference: { features: ['d1', 'd2', 'd3'], metric: 'euclidean', scale: 'standardize' }` takes one column of numbers for each feature (none of them empty), and `reference: { bits: 'fp', form: 'positions', width: 2048 }` takes a column whose cells list the positions of the bits that are on, separated by spaces (`form: 'string'` reads a text of 0 and 1 of the same length in every row instead, and takes the width from it; `metric` is `tanimoto` for fingerprints). An empty cell is no value. A cell has to be a number in the plain sense (a sign, digits, a decimal point, an exponent) and `NaN`, `Infinity` or `0x10` are refused. A mark takes the rows whose cell equals the given text exactly. A column that is missing, a column named twice, a quote that is never closed, a row of the wrong length or a cell that is not a number is a `RangeError` that names the line.

## Checking the map against the original space

A map made by an embedding puts points near each other when the method decided so. That is not the same as the compounds being near each other in the space the method started from, and a picture cannot tell the two apart. The file can carry that space, under `reference`, and then the page can measure the difference.

```json
"reference": {
  "label": "descriptors",
  "metric": "euclidean",
  "scale": "standardize",
  "features": [[0.3, 1.2, -4.0], [0.1, 0.9, -3.5], [2.2, 0.4, 0.0]]
}
```

```json
"reference": {
  "label": "Morgan fingerprints, radius 2",
  "metric": "tanimoto",
  "width": 2048,
  "bits": [[1, 80, 513], [1, 77], [80, 513, 1999]]
}
```

- **Numbers.** `features` has one row for each point, in the order of `ids`, and every row has the same length. No number may be missing: a point without one has no honest distance to the others, so the file is refused and not filled in. `metric` is `euclidean`, `manhattan` or `cosine`. `scale` is `none` (the default) or `standardize`, which shifts each number to mean 0 and divides it by its standard deviation over all the points (the population one, so that nothing depends on how many points there are); a number that is the same for every point becomes 0 and the file gets a warning. The cosine distance is taken on the rows as given, so it does not combine with `standardize`, and a row of zeros is refused for it.
- **Fingerprints.** `bits` has one list for each point of the positions of the bits that are on, in ascending order, each once and each below `width`. `metric` is `tanimoto`: the distance is 1 minus the number of bits on in both, divided by the number of bits on in either. Two points with no bit on are at distance 0 from each other and 1 from every point that has one, and the file gets a warning that says how many there are.
- A `label` of at most 200 characters is shown above the check. Everything is validated as the rest of the file is: an infinite number, text where a number belongs, a repeated bit, a row of the wrong length, a field the format does not know and a limit exceeded are each refused whole, with the place named.

### What is measured

For a point *i* and a number *k* (the panel offers 5, 10, 20 and 50, and `runCheck()` takes any whole number from 1 to 50; 10 is the default), the page lists the *k* points nearest to *i* in the original space and the *k* nearest on the map. It uses the Euclidean distance on the map and the distance of the `reference` in the original space. A tie is settled by the position in the file, the earlier point counting as nearer, in both lists. The panel says for how many of the points checked the *k*th and the (*k*+1)th place were a tie, so that it is visible how often the file order mattered.

- **Neighbour overlap.** The number of points in both lists, divided by *k*. It is 1 when the map keeps all the nearest points and 0 when it keeps none. A map with the same points in random places scores about *k* / (*n* - 1), which the panel prints beside the result.
- **Trustworthiness** (Venna and Kaski). A point that is on the map list but not on the original list is a false neighbour. It costs its rank in the original ordering minus *k*, so that a point that was just outside the original list costs little and one that was far away costs much. The costs are added for the point and scaled by 2 / (*k* (2*n* - 3*k* - 1)), so that the worst possible map scores 0 and a perfect one 1. Continuity is the same with the roles exchanged: a point on the original list but not on the map list costs its rank in the map ordering minus *k*.
- **Rank correlation of distances.** The Spearman correlation, with mid-ranks for ties, between the distance in the original space and the distance on the map over pairs of points: over all pairs when there are no more than 20,000 of them (200 points or fewer), otherwise over 20,000 pairs, each of two different points, drawn with the same seed.

Each of the three per-point values is also a column of the map: `map_overlap`, `map_trust` and `map_continuity`. A point that was not checked has no value there (and the legend says so), so a column cannot be mistaken for a measurement it is not.

### Exact, or a sample, and which

The cost of checking one point is one pass over all points in each of the two spaces, so checking all *n* points costs about *n* squared distances. The panel offers two choices. "A sample (a few seconds)" checks the points that fit in a budget of 3,000 million inner steps (and at least 100 points, never more than all), chosen without replacement with a seeded generator, and says how many. "All of them" checks every point. In both cases the values for the points that were checked are exact; what a sample leaves open is the mean over all points, and for that the panel prints the standard error with the finite-population correction (it is 0, and printed as exact, when every point was checked). The summary has `sampled` set to true or false, the number of points evaluated, the seed, and the standard errors, so a figure taken from a sample cannot be quoted as one taken from all points. Running twice with the same seed gives the same sample and the same numbers; the sample is not a random choice made behind your back.

On the demo (20,000 points, six numbers for each) the default plan checks about 4,000 points in about a second and gives an overlap within its stated error of the value from all 20,000 points, which takes about 4 seconds in Node.

### What the numbers do not say

- At large *n*, trustworthiness and continuity are close to 1 for a map that has the right neighbourhoods roughly and not exactly, because a neighbour that was lost is usually still among the first few hundred points of the other list, and the penalty is measured against a list of *n*. On the demo they are 0.999 where the overlap is 0.63. A map with its positions shuffled scores 0.5 on both. The overlap is the strict measure; the two rank measures are for comparing two maps of the same file.
- The check compares the map with the space in the file and only with that. A different set of descriptors, a different scaling or a different metric is a different original space and gives a different answer.
- Distances in the original space are only as meaningful as the descriptors. A high overlap says the map keeps the neighbours of that space, not that the neighbours are chemically alike.
- The check measures neighbourhoods of the *k* nearest points. It does not measure whether a gap on the map is a gap in the original space or whether two clusters that look apart are apart.

## Script access

```js
const el = document.querySelector('chemspace-atlas');
el.addEventListener('chemspace-atlas-change', (e) => console.log(e.detail));   // { colorBy, visible, selected, tool, query }
el.setAtlas(doc);                                    // a document; refused whole if it has problems
el.set({ color: 'class', robust: true, size: 3, tool: 'lasso', ghost: false,
         marks: ['measured'], filters: { numbers: { score: { min: 0 } } },
         selected: ['C0001'], query: { x: 1, y: 2 }, view: 'fit' });
el.select(['C0001', 'C0002'], 'add');                // 'replace' (default), 'add', 'remove' or 'toggle'
el.setQuery({ x: 1, y: 2, id: 'my query' });         // null removes it
el.reset();                                          // show the whole map
el.getState();                                       // colour, view, filters, counts, selected ids, marks, neighbours, summary, check, compare, warnings
el.record();                                         // the record of what is shown (below)

const summary = await el.runCheck({ k: 10, points: 'all' });   // the check; options k, points ('all' or a number), budget, seed, pairs
el.stopCheck();                                      // stops one that is running; nothing is kept of it
el.getCheck();                                       // the summary of the last check, or null
el.addEventListener('chemspace-atlas-check', (e) => console.log(e.detail));   // the same summary, when a check finishes
```

`runCheck()` works in slices so that the page stays responsive, and rejects with a `RangeError` when it cannot run (no original space in the file, `k` outside 1 to 50, fewer points than 2*k* + 1). When it finishes, `map_overlap`, `map_trust` and `map_continuity` are columns of the map. Starting a new check or loading a new file replaces the old result.

`set()` checks every value before it changes anything: a column that is not in the file, a mark that does not exist, a filter with a minimum above its maximum, an id that is not on the map, a tool that is not one of the two, or a setting it does not know raises a `RangeError` and leaves the view as it was. A filter is written `{ numbers: { column: { min, max, missing } }, categories: { column: { values: [...], missing } } }`; `missing` is false when left out.

`src/core.js` holds the calculation without any DOM, so it runs in Node (`npm install github:mohamedtalaat-gif/chemspace-atlas#1.1.0`):

```js
import { validateAtlas, buildAtlas, buildGrid, nearestK, applyFilters, selectPolygon, withColumns } from 'chemspace-atlas/core';
import { checkFidelity, summarizeCheck, checkColumns, comparePoint } from 'chemspace-atlas/fidelity';

const { ok, errors, doc } = validateAtlas(JSON.parse(text));
if (ok) {
  const atlas = buildAtlas(doc);
  const grid = buildGrid(atlas);
  console.log(nearestK(atlas, grid, 0.5, 1.5, 10).map((n) => [atlas.ids[n.index], n.distance]));
  if (atlas.reference) {
    const check = checkFidelity(atlas, { k: 10, points: 'all' });          // exact for every point
    console.log(summarizeCheck(check).overlap);                             // { mean, se: null }
    const withResults = withColumns(atlas, checkColumns(check));            // map_overlap, map_trust, map_continuity
    console.log(comparePoint(atlas, 0, 10).shared);                         // how many of its 10 nearest are the same
  }
}
```

## The record of what is shown

`record()`, `provenance(doc)` in `core.js` and the panel "Record of what is shown" under the map give the same record: the version, the SHA-256 of the checked document as canonical text (keys sorted, numbers as JavaScript writes them), the counts of points, columns, marks and marked points (and, when there is an original space, what kind it is, its metric and its size), and the SHA-256 of the rules the page follows (the colour steps, the percentiles, the filter and nearest-point rules, how the original space and its distances are read, what the check measures, the limits). The document hash covers the original space too. When a check has been run, `record()` and the panel add its summary: the number of neighbours, the points evaluated, whether that was a sample and with which seed, and each mean with its standard error. The record has no date and no machine in it on purpose: the same file and version give the same two hashes in Node and in the browser, and a change to a rule changes the second one. The record is computed when it is asked for, not when the file loads. The SHA-256 is written out in `src/sha256.js` so that it is synchronous in both places; tests compare it with the standard vectors and with `node:crypto`.

## Tests

`npm test` runs `scripts/check-test-count.mjs`, which does four things in one command:

- It runs every file in `test/` and counts the `test(` calls it finds in them. The count has to equal the number the runner reports as run and as passed. `node --test` alone accepts a test that never registers, for instance one inside a condition that is false. A skipped or todo test fails the check, and so does a count below the floor in `package.json`, so a test cannot disappear unnoticed. Raise the floor when tests are added.
- The calculations are checked against values worked out by hand on a map of eight points (`core.test.js`): the quantiles and summaries, filters with their ends, the 64 colour steps with the largest value in the last one, the 2nd to 98th percentile cut, the nearest points with a tie and a mask and a distance limit that falls exactly on a point, a lasso round a concave polygon and a vertex level with points, the keyboard hop, the view and the zoom that keeps the point under the pointer.
- The hostile input in `test/hostile.json` (114 documents: text where a number belongs, infinities, an id repeated or with control characters, a column named `constructor`, a mark on a point that is not there, a 51st column, more categories than are allowed, and for the original space a missing number, a row too long or too short, one row too many, a bit repeated, out of order or past the width, a width of zero, the cosine distance with scaling, a row of zeros for cosine, the wrong metric for the kind) must be refused with a message that names the place, never with another kind of error. Further tests cover keys such as `__proto__`, frozen input, the cap on the number of problems and the limits on points and on values.
- The seeded fuzz tests (`test/fuzz.test.js`) draw 300 valid maps and compare the compiled arrays with the document, compare 400 nearest-point searches (with ties, masks, limits and queries outside the map) with a brute-force search, compare 300 lassos with an independent winding-number test, the quantiles with the direct formula, the filters and the colour steps with the stated rules point by point, the selection modes with set arithmetic, the view with its inverse, and push 1,500 randomly damaged documents and 800 random tables through the checker and the CSV reader, each of which has to be refused with a message or accepted and then be safe to use, with no other outcome. The generator has to reach both outcomes many times, so a generator that stops being hostile fails. The seeds are fixed in the file, so a failure repeats.

The check is tested against a brute-force version written separately: for 32 small maps, with many ties on purpose and all four metrics, the neighbour lists, the overlap, trustworthiness and continuity of every point equal what a full sort of all the other points gives, exactly. A map that is the original space gives 1 for all three, and a map with its positions shuffled gives an overlap near *k* / (*n* - 1) and the other two near 0.5. The standard error is tested by checking that, over 30 seeds, the mean of a sample lies within three standard errors of the mean over all points; a runner that is stepped in slices gives the same result as one that runs in one go; the seeded generator is pinned to its first outputs and to an independently written copy of the same algorithm; the sample and the pairs are the same for the same seed and different for another. The demo is checked on every point: an overlap well above the shuffled value, much below 1, different from one series to another, and a sample of 2,000 within a few standard errors of it.

The drawing is plain functions from numbers to canvas calls (`src/draw.js`), so Node runs them against a recording stand-in for a canvas: a test checks that no number that is not finite reaches the canvas, that every point drawn is inside the plot area, that colours change at most once for each colour slot, that points that fail a filter are drawn faintly or not at all, that marked sets and the selection are counted only where they pass the filters, and that the ticks have no floating-point drift. Text that goes into the page as markup is escaped; I checked that by loading a file whose title, labels, units, categories and ids are markup and finding no element created from it. The demo data are rebuilt from the seed by a test and must equal the file byte for byte.

To see whether the tests would notice a mistake, I changed the code in 50 ways by hand (a boundary of a filter, the rounding of a colour step, the percentiles of the robust cut, the number of category colours, the tie rule and the stopping rule of the nearest-point search, the sign of the pan, the anchor of the zoom, a duplicate id accepted, a key order that leaks into the record, a byte-order mark kept, a mark chosen by substring, ticks with drift, the order in which points with no value are drawn, a hidden point ringed, and others) and ran the tests on each copy. Each was caught, except two that turned out not to change what the code does: reading the polygon test from the left instead of the right gives the same parity, and a point level with a vertex is counted once by either half-open rule.

The code for the original space and the check was put through the same test with 50 more changes (the standard deviation of the scaling taken from a sample, no square root in the Euclidean distance, the Tanimoto similarity instead of its distance, a bit mark that is not cleared between points, a bit position at the width accepted, the limit on numbers doubled, a row too many accepted, the swap of the seeded sample drawn from the whole list instead of the rest, a later point of equal distance preferred to an earlier one, an off-by-one in the rank penalty, the wrong normaliser, the rank taken in the wrong space, the missing finite-population factor, tied ranks given the lowest rank, unchecked points given 0 instead of no value, the seed ignored, and others), and with 10 changes to the drawing of one point's comparison. All were caught except two of the 50 that do not change the result: a number that is the same for every point becomes 1 instead of 0 after scaling, which moves every point by the same amount, and the identity of the (*k*+1)th point in the list that is only used to see whether the edge was a tie.

The size and speed budgets are in `test/budget.test.js`: the code shipped to the page is about 145 KB (44 KB gzipped) and the test fails above 152 KB raw or 46.5 KB gzipped; the demo data are 1.8 MB (516 KB gzipped), of which the original space is 0.69 MB. On a map of 200,000 points with three columns and two marked sets, checking and compiling took 60 ms in Node, a filter 2 ms, three colourings 28 ms, 100 searches for the ten nearest points 22 ms, a lasso with its summary 4 ms, one redraw of both layers 7 ms against the recording stand-in, and the record 0.4 s. An original space at its limits (200,000 points with 25 numbers each, or with 49 bits on in a width of 2,048) took 150 ms or 65 ms to check and compile, 12 to 16 ms for each point checked (so 20 points take under half a second and the default plan of about 270 or 115 points a few seconds), 11 to 16 ms to compare one point, and 1.4 to 2.3 s for the record. In a desktop browser the component took about 130 ms to load that map and about 50 ms of script for a full redraw (one measurement, with the page in the background, so only the order of magnitude is meant). Nothing here is loaded from another origin, and a test checks that no import, fetch or script in the code or the demo points to one, and that the code uses no cookies and no web storage. I did not measure the load on a slow connection; the size is the figure to judge that by.

## Limits

- The positions are taken from the file. The page does not know how an embedding was made, with what descriptors or with what settings. Without a `reference` in the file it cannot say how far two compounds that lie close together on the map are from each other in the space they were embedded from, and says so instead of drawing a conclusion. With one, the check measures the neighbourhoods of the points it checks and nothing more (see "What the numbers do not say"). The distances printed in the query and the selection are distances on the map. Different settings of the same method, or a different seed, give different maps of the same compounds.
- On a large file the check is by default a sample, and its means have a standard error; only "all of them" is exact for the whole map, and it takes time in proportion to the square of the number of points (about 4 seconds for 20,000 points with six numbers each; for 200,000 points, several minutes to tens of minutes, depending on the number of descriptors).
- A point with no original-space numbers cannot be on the map, so a file with a gap in its original space is refused rather than checked on a part of it.
- Clusters and gaps on a map can be made by the method as much as by the compounds. The page draws them and does not test them.
- One scale is used for both axes. A map whose axes were not meant to be compared (two unrelated quantities) is drawn as if they were.
- Beyond eight categories, one colour stands for all the others, and the legend counts them. A column with many categories is better read by filtering for the ones of interest.
- A numeric colour scale has 64 steps and a legend of its two ends. It lets the eye order the points; it is not a way to read a value.
- With many points on top of one another the map shows the colour drawn last, which is the colour of the highest slot, not the most common colour. The page does not aggregate, sample or add transparency.
- A click takes the nearest point within 12 pixels, so one point at a time. Where points overlap, the one picked is the one nearest to the pointer, ties going to the one earlier in the file.
- The summary of a selection gives medians and counts beside those of all points. It does not test whether they differ, and a selection made by hand round a feature of the map is not a random sample.
- A point without a value in the colour column is drawn in its own colour and is not part of any step of the scale.
- Pinch to zoom is not handled on a touch screen; use the buttons.

## Data and credits

The demo data are synthetic. `scripts/make-demo.mjs` builds 20,000 points: twelve clusters, each a rotated Gaussian with its own size, weight and orientation, kept apart from one another, plus a thin scatter of 4% over the whole area; the series of a point is its cluster. The score varies smoothly over the map (a sum of a sine in one direction and a cosine in the other), with an offset for each cluster and noise, and 4% of the scores are left out; the class is cut from the score at fixed thresholds; the penalty is a skewed non-negative number (an exponential variable scaled by position) so that the percentile colouring has something to do; the size is log-normal and 8% of it is left out. One hundred and fifty points chosen at random are marked as measured and thirty from the high class as proposed. The original space of the demo is six numbers for each point, made after everything above from a second generator, so that the positions and columns do not depend on it: the two coordinates of the map, a third number that belongs to the series (a point of the thin scatter gets one of its own, at random) and three numbers of noise, more of it for some series than for others. The map therefore keeps the neighbours of some points well, of others badly and of the scatter hardly at all, which is what the check is for: the overlap at *k* = 10 is 0.63 over all points and from 0.42 to 0.87 from one series to another. It is an illustration of the check, not a model of any real descriptor set. The seed is fixed in the file, so the same file comes out every time. No compound, structure or measurement from any laboratory is in this repository, and the ids are only counters.

The BBB Engine (Gabr Lab, Columbia University) is why I wrote it; the engine itself is not part of this repository and nothing from it is used here.

## Licence

MIT. See `LICENSE`.
