# chemspace-atlas

A web component that draws a two-dimensional map of points on a canvas, 200,000 of them at most, and gives the controls to read it: colour by a number or a category, filters on any column, a lasso, marked sets, the nearest points to a position, and a summary of whatever is selected set beside the same summary of all points. I wrote it to look at a library of compounds laid out by an embedding, from the coordinates and the columns that were written down, without a second model standing between the reader and the file.

```html
<chemspace-atlas src="atlas.json" color="score"></chemspace-atlas>

<script type="module" src="https://cdn.jsdelivr.net/gh/mohamedtalaat-gif/chemspace-atlas@1.0.0/src/chemspace-atlas.js"></script>
```

The demo in `demo/` shows a synthetic map (see Data and credits). It must be served over HTTP, because modules and `fetch` do not work from `file://`:

```bash
python3 -m http.server 8000   # then open http://localhost:8000/demo/
```

## What is shown

Nothing is embedded, fitted or predicted by the page. The positions are the ones in the file, and the page checks them, draws them and computes summaries.

- **The map.** One square per point, positioned by the file's `x` and `y`, with one scale for both axes so that a circle of equal distance stays a circle. The view starts fitted to the whole extent. Axes, grid and the names of the axes are drawn from the document.
- **Colour.** By a number column, in 64 equal steps from its smallest to its largest value, or from its 2nd to its 98th percentile when the box under "Colour by" is ticked (the legend then says how many points lie beyond each end; they are drawn in the end step). By a category column, the first eight categories get a colour each (the Okabe and Ito set, chosen to stay apart for the common kinds of colour-blindness) and every further category shares one grey, named in the legend with its count. A point without a value has its own colour and is counted in the legend.
- **Filters.** Under "Filters": a lowest and a highest value for each number column, ends included, and a tick for each category of each category column. A point without a value passes a filter on that column only if "keep points without a value" is ticked. A point that fails a filter is drawn faintly (or not at all, if you untick the box above the map), and cannot be reached by a click, the lasso, the nearest points of a query or the keyboard.
- **Marked sets.** A mark is a named list of points of the file (for instance the compounds that were measured, and the ones proposed next). Each mark has its own shape and colour, drawn over the points, and a tick box to hide it. The number beside it counts how many of its points pass the filters.
- **Selection.** A click takes the point nearest to the pointer within 12 pixels; Shift-click toggles it, Alt-click removes it, a click on empty space clears the selection. In Lasso mode, drag round the points; Shift adds, Alt removes. Under the map, the selection is summarised column by column beside all points: for a number column the median, the middle half and the range; for a category column the three most frequent categories with their share; and the number of points without a value. The centre of the selection is the mean of its positions on the map, and nothing more.
- **Query.** A position given as two numbers (or the centre of the selection) is drawn as a star, with a dashed line to each of its ten nearest points that pass the filters, listed with their distance and their value in the colour column. The distance is the distance on the map. It is not a distance between the compounds.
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

The file is checked when it loads and the first three problems of each list are printed above the map, with the list, the position and the reason. A document with a problem is refused whole: the map is not drawn from a part of it. Nothing is repaired. Text given where a number belongs, an infinite number, a value larger than 1e9 in size, an id with spaces at its ends, a repeated id, a list of the wrong length, a field the format does not know, a category that is not in `categories` and a mark on an id that is not on the map are each refused. The limits are 200,000 points, 50 columns, 5,000,000 values in all, 50 categories in a column, 8 marks and 200 characters in any text; a file over a limit is refused, not cut. The list of problems stops at the first 100 and says so.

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

An empty cell is no value. A cell has to be a number in the plain sense (a sign, digits, a decimal point, an exponent) and `NaN`, `Infinity` or `0x10` are refused. A mark takes the rows whose cell equals the given text exactly. A column that is missing, a column named twice, a quote that is never closed, a row of the wrong length or a cell that is not a number is a `RangeError` that names the line.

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
el.getState();                                       // colour, view, filters, counts, selected ids, marks, neighbours, summary, warnings
el.record();                                         // the record of what is shown (below)
```

`set()` checks every value before it changes anything: a column that is not in the file, a mark that does not exist, a filter with a minimum above its maximum, an id that is not on the map, a tool that is not one of the two, or a setting it does not know raises a `RangeError` and leaves the view as it was. A filter is written `{ numbers: { column: { min, max, missing } }, categories: { column: { values: [...], missing } } }`; `missing` is false when left out.

`src/core.js` holds the calculation without any DOM, so it runs in Node (`npm install github:mohamedtalaat-gif/chemspace-atlas#1.0.0`):

```js
import { validateAtlas, buildAtlas, buildGrid, nearestK, applyFilters, selectPolygon } from 'chemspace-atlas/core';

const { ok, errors, doc } = validateAtlas(JSON.parse(text));
if (ok) {
  const atlas = buildAtlas(doc);
  const grid = buildGrid(atlas);
  console.log(nearestK(atlas, grid, 0.5, 1.5, 10).map((n) => [atlas.ids[n.index], n.distance]));
}
```

## The record of what is shown

`record()`, `provenance(doc)` in `core.js` and the panel "Record of what is shown" under the map give the same record: the version, the SHA-256 of the checked document as canonical text (keys sorted, numbers as JavaScript writes them), the counts of points, columns, marks and marked points, and the SHA-256 of the rules the page follows (the colour steps, the percentiles, the filter and nearest-point rules, the limits). The record has no date and no machine in it on purpose: the same file and version give the same two hashes in Node and in the browser, and a change to a rule changes the second one. The record is computed when it is asked for, not when the file loads. The SHA-256 is written out in `src/sha256.js` so that it is synchronous in both places; tests compare it with the standard vectors and with `node:crypto`.

## Tests

`npm test` runs `scripts/check-test-count.mjs`, which does four things in one command:

- It runs every file in `test/` and counts the `test(` calls it finds in them. The count has to equal the number the runner reports as run and as passed. `node --test` alone accepts a test that never registers, for instance one inside a condition that is false. A skipped or todo test fails the check, and so does a count below the floor in `package.json`, so a test cannot disappear unnoticed. Raise the floor when tests are added.
- The calculations are checked against values worked out by hand on a map of eight points (`core.test.js`): the quantiles and summaries, filters with their ends, the 64 colour steps with the largest value in the last one, the 2nd to 98th percentile cut, the nearest points with a tie and a mask and a distance limit that falls exactly on a point, a lasso round a concave polygon and a vertex level with points, the keyboard hop, the view and the zoom that keeps the point under the pointer.
- The hostile input in `test/hostile.json` (71 documents: text where a number belongs, infinities, an id repeated or with control characters, a column named `constructor`, a mark on a point that is not there, a 51st column, more categories than are allowed) must be refused with a message that names the place, never with another kind of error. Further tests cover keys such as `__proto__`, frozen input, the cap on the number of problems and the limits on points and on values.
- The seeded fuzz tests (`test/fuzz.test.js`) draw 300 valid maps and compare the compiled arrays with the document, compare 400 nearest-point searches (with ties, masks, limits and queries outside the map) with a brute-force search, compare 300 lassos with an independent winding-number test, the quantiles with the direct formula, the filters and the colour steps with the stated rules point by point, the selection modes with set arithmetic, the view with its inverse, and push 1,500 randomly damaged documents and 800 random tables through the checker and the CSV reader, each of which has to be refused with a message or accepted and then be safe to use, with no other outcome. The generator has to reach both outcomes many times, so a generator that stops being hostile fails. The seeds are fixed in the file, so a failure repeats.

The drawing is plain functions from numbers to canvas calls (`src/draw.js`), so Node runs them against a recording stand-in for a canvas: a test checks that no number that is not finite reaches the canvas, that every point drawn is inside the plot area, that colours change at most once for each colour slot, that points that fail a filter are drawn faintly or not at all, that marked sets and the selection are counted only where they pass the filters, and that the ticks have no floating-point drift. Text that goes into the page as markup is escaped; I checked that by loading a file whose title, labels, units, categories and ids are markup and finding no element created from it. The demo data are rebuilt from the seed by a test and must equal the file byte for byte.

To see whether the tests would notice a mistake, I changed the code in 50 ways by hand (a boundary of a filter, the rounding of a colour step, the percentiles of the robust cut, the number of category colours, the tie rule and the stopping rule of the nearest-point search, the sign of the pan, the anchor of the zoom, a duplicate id accepted, a key order that leaks into the record, a byte-order mark kept, a mark chosen by substring, ticks with drift, the order in which points with no value are drawn, a hidden point ringed, and others) and ran the tests on each copy. Each was caught, except two that turned out not to change what the code does: reading the polygon test from the left instead of the right gives the same parity, and a point level with a vertex is counted once by either half-open rule.

The size and speed budgets are in `test/budget.test.js`: the code shipped to the page is about 97 KB (29 KB gzipped) and the test fails above 106 KB raw or 32.5 KB gzipped; the demo data are 1.1 MB (315 KB gzipped). On a map of 200,000 points with three columns and two marked sets, checking and compiling took 60 ms in Node, a filter 2 ms, three colourings 28 ms, 100 searches for the ten nearest points 22 ms, a lasso with its summary 4 ms, one redraw of both layers 7 ms against the recording stand-in, and the record 0.4 s. In a desktop browser the component took about 130 ms to load that map and about 50 ms of script for a full redraw (one measurement, with the page in the background, so only the order of magnitude is meant). Nothing here is loaded from another origin, and a test checks that no import, fetch or script in the code or the demo points to one, and that the code uses no cookies and no web storage. I did not measure the load on a slow connection; the size is the figure to judge that by.

## Limits

- The positions are taken from the file. The page does not know how an embedding was made, with what descriptors or with what settings, and cannot say how far two compounds that lie close together on the map are from each other in the space they were embedded from. The distances it prints are distances on the map. Different settings of the same method, or a different seed, give different maps of the same compounds.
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

The demo data are synthetic. `scripts/make-demo.mjs` builds 20,000 points: twelve clusters, each a rotated Gaussian with its own size, weight and orientation, kept apart from one another, plus a thin scatter of 4% over the whole area; the series of a point is its cluster. The score varies smoothly over the map (a sum of a sine in one direction and a cosine in the other), with an offset for each cluster and noise, and 4% of the scores are left out; the class is cut from the score at fixed thresholds; the penalty is a skewed non-negative number (an exponential variable scaled by position) so that the percentile colouring has something to do; the size is log-normal and 8% of it is left out. One hundred and fifty points chosen at random are marked as measured and thirty from the high class as proposed. The seed is fixed in the file, so the same file comes out every time. No compound, structure or measurement from any laboratory is in this repository, and the ids are only counters.

The BBB Engine (Gabr Lab, Columbia University) is why I wrote it; the engine itself is not part of this repository and nothing from it is used here.

## Licence

MIT. See `LICENSE`.
