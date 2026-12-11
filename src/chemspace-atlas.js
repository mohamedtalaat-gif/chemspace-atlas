/*!
 * chemspace-atlas: a map of points on a canvas, with the controls to read it. Colour by a number or a category, filters on any
 * column, a lasso, marked sets, the nearest points to a query, and a summary of whatever is selected next to the same summary
 * of all points. The coordinates are taken as given; nothing is embedded or fitted here. When the file carries the original
 * space the map was made from, the page measures how well the map keeps each point's neighbours. The arithmetic is in core.js
 * and fidelity.js, the drawing in draw.js. No dependencies. MIT licence.
 */
import {
  validateAtlas, buildAtlas, withColumns, buildGrid, applyFilters, checkFilters, colorSpec, nearestK, selectPolygon, mergeSelection, hop, summarizeSelection,
  fitView, toScreen, toMap, zoomAt, panView, describeMap, formatNumber, provenance, NEIGHBOURS,
} from './core.js';
import { CHECK, CHECK_COLUMNS, checkPlan, fidelityRunner, comparePoint, checkColumns, summarizeCheck } from './fidelity.js';
import { esc, num, drawBase, drawOverlay, legendFor, THEMES, markShape, plotRect } from './draw.js';

const TOOLS = ['move', 'lasso'];
const SIZE = { min: 1, max: 8, step: 0.5, default: 2.5 };
const IDS_SHOWN = 50;
const GLYPH = { ring: '○', diamond: '◇', triangle: '△', square: '□' };
const CHECK_KS = [5, 10, 20, 50];
const METRIC_TEXT = { euclidean: 'Euclidean distance', manhattan: 'Manhattan distance', cosine: 'cosine distance', tanimoto: 'Tanimoto distance (1 minus the Tanimoto similarity)' };

const CSS = `
[hidden] { display: none !important; }
:host { display: block; font-family: var(--ca-font, system-ui, sans-serif); color: var(--ca-text, #e1e8f2); --_ac: var(--ca-accent, #e8cf5a); }
:host([theme='light']) { color: var(--ca-text, #0e1726); --_ac: var(--ca-accent, #8f7a10); }
.card { border: 1px solid var(--ca-rule, #2b3d57); border-radius: 8px; background: var(--ca-bg, #162234); padding: 1rem 1.1rem 0.9rem; }
:host([theme='light']) .card { border-color: var(--ca-rule, #cdd6e3); background: var(--ca-bg, #ffffff); }
header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2rem 1rem; margin-bottom: 0.5rem; }
h3 { margin: 0; font-size: 1.1rem; font-weight: 600; } h4 { margin: 0.9rem 0 0.2rem; font-size: 0.95rem; font-weight: 600; }
.sub, .note, .hint { color: var(--ca-muted, #93a3ba); font-size: 0.85rem; }
:host([theme='light']) .sub, :host([theme='light']) .note, :host([theme='light']) .hint { color: var(--ca-muted, #51627b); }
select, button, input { font: inherit; color: inherit; }
select, input[type=number] { background: transparent; border: 1px solid var(--ca-rule, #2b3d57); border-radius: 5px; padding: 0.2rem 0.4rem; max-width: 100%; min-width: 0; }
input[type=number] { width: 6.5rem; }
select option { color: #0e1726; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.9rem; margin: 0.2rem 0 0.5rem; font-size: 0.9rem; }
.bar label { display: inline-flex; align-items: center; gap: 0.35rem; }
input[type=range] { accent-color: var(--_ac); width: 7rem; }
.btn { background: transparent; border: 1px solid var(--ca-rule, #2b3d57); border-radius: 5px; padding: 0.15rem 0.7rem; cursor: pointer; }
.btn[aria-pressed='true'] { border-color: var(--_ac); }
.btn:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--_ac); outline-offset: 2px; }
.btn:disabled { opacity: 0.45; cursor: default; }
.legend { display: flex; flex-wrap: wrap; gap: 0.2rem 1rem; font-size: 0.85rem; margin: 0.2rem 0 0.4rem; align-items: center; }
.legend span { display: inline-flex; align-items: center; gap: 0.35rem; } .legend i { display: inline-block; width: 0.8rem; height: 0.8rem; border-radius: 2px; }
.legend .grad { display: inline-block; width: 10rem; height: 0.7rem; border-radius: 3px; }
.stage { position: relative; width: 100%; border: 1px solid var(--ca-rule, #2b3d57); border-radius: 6px; overflow: hidden; }
.stage:focus-visible { outline: 2px solid var(--_ac); outline-offset: 2px; }
.stage canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
.stage canvas.top { touch-action: none; }
.stage.move canvas.top { cursor: grab; } .stage.lasso canvas.top { cursor: crosshair; }
.at { font-size: 0.88rem; font-variant-numeric: tabular-nums; min-height: 1.4em; margin: 0.3rem 0; overflow-wrap: anywhere; }
.readout { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 0.4rem 1rem; margin: 0.6rem 0 0.3rem; }
.readout div { font-size: 0.85rem; color: var(--ca-muted, #93a3ba); }
:host([theme='light']) .readout div { color: var(--ca-muted, #51627b); }
.readout strong { display: block; font-size: 1.1rem; font-weight: 600; color: var(--ca-text, #e1e8f2); font-variant-numeric: tabular-nums; }
:host([theme='light']) .readout strong { color: var(--ca-text, #0e1726); }
details { margin-top: 0.6rem; font-size: 0.88rem; } summary { cursor: pointer; color: var(--ca-muted, #93a3ba); }
fieldset { border: 1px solid var(--ca-rule, #2b3d57); border-radius: 6px; margin: 0.4rem 0; padding: 0.3rem 0.6rem 0.5rem; }
legend { font-size: 0.85rem; padding: 0 0.3rem; }
fieldset label { display: inline-flex; align-items: center; gap: 0.3rem; margin: 0.1rem 0.8rem 0.1rem 0; }
table { border-collapse: collapse; margin-top: 0.4rem; font-variant-numeric: tabular-nums; font-size: 0.85rem; }
th, td { padding: 0.15rem 1rem 0.15rem 0; text-align: left; vertical-align: top; } th { font-weight: 600; }
.ids { overflow-wrap: anywhere; font-size: 0.8rem; color: var(--ca-muted, #93a3ba); }
progress { width: 12rem; max-width: 100%; accent-color: var(--_ac); vertical-align: middle; }
dl.chk { margin: 0.5rem 0; } dl.chk > div { margin: 0 0 0.55rem; } dl.chk dt { display: inline; font-weight: 600; }
dl.chk dd { margin: 0; } dl.chk dd.val { display: inline; margin-left: 0.6rem; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--_ac); }
.note { margin: 0.7rem 0 0; } .err { color: var(--ca-error, #ff7070); font-size: 0.9rem; } .warn { color: var(--ca-muted, #93a3ba); font-size: 0.85rem; }
pre.rec { margin: 0.4rem 0 0; font-size: 0.78rem; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ca-muted, #93a3ba); }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

const pct = (v) => (v === null ? 'n/a' : `${Number((v * 100).toPrecision(2))}%`);

class ChemspaceAtlas extends HTMLElement {
  static get observedAttributes() { return ['src', 'color', 'size', 'tool', 'theme']; }

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.atlas = null; // what is shown: the file's columns, and after a check the per-point results too
    this.base = null; // the atlas of the file alone
    this.doc = null;
    this.grid = null;
    this.check = null;
    this.run = null;
    this.compare = null;
    this.checkK = NEIGHBOURS;
    this.checkPoints = '';
    this.checkError = '';
    this._cmpKey = '';
    this._rate = null;
    this.spec = { kind: 'none', name: null };
    this.colorBy = null;
    this.wantedColor = null;
    this.robust = false;
    this.size = SIZE.default;
    this.ghost = true;
    this.tool = 'move';
    this.filters = { numbers: Object.create(null), categories: Object.create(null) };
    this.mask = null;
    this.visible = 0;
    this.selected = new Int32Array(0);
    this.marksShown = new Set();
    this.query = null;
    this.neighbours = [];
    this.hover = -1;
    this.view = null;
    this.fitted = true;
    this.w = 0;
    this.h = 0;
    this.lasso = null;
    this.error = '';
    this.warnings = [];
    this.attrErrors = [];
    this.built = false;
    this._prov = null;
    this._raf = 0;
    this._dirty = { base: false, over: false };
    this._ro = null;
  }

  connectedCallback() {
    this.attrErrors = [];
    const size = this.getAttribute('size');
    if (size !== null) { const v = Number(size); if (size.trim() !== '' && Number.isFinite(v) && v >= SIZE.min && v <= SIZE.max) this.size = v; else this.attrErrors.push(`size="${size}" is not a number from ${SIZE.min} to ${SIZE.max}; ${this.size} is used.`); }
    const tool = this.getAttribute('tool');
    if (tool !== null) { if (TOOLS.includes(tool)) this.tool = tool; else this.attrErrors.push(`tool="${tool}" is not one of ${TOOLS.join(', ')}; "${this.tool}" is used.`); }
    this.wantedColor = this.getAttribute('color');
    this.build();
    this.update();
    if (typeof ResizeObserver !== 'undefined') { this._ro = new ResizeObserver(() => this.resize()); this._ro.observe(this.root.querySelector('.stage')); }
    if (this.getAttribute('src')) this.loadSrc(this.getAttribute('src'));
  }

  disconnectedCallback() {
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
  }

  attributeChangedCallback(name, _old, value) {
    if (!this.built || value === null) return;
    if (name === 'src') return this.loadSrc(value);
    if (name === 'theme') { this.schedule(true, true); return this.update(); }
    this.attrErrors = this.attrErrors.filter((m) => !m.startsWith(`${name}=`));
    if (name === 'color') { this.wantedColor = value; if (!this.atlas) return; }
    try { this.set({ [name]: name === 'size' ? Number(value) : name === 'color' && value === '' ? null : value }); } catch (e) {
      this.attrErrors.push(`${name}="${value}": ${e.message}`);
      this.update();
    }
  }

  async loadSrc(src) {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`${src} answered ${res.status}`);
      this.setAtlas(await res.json());
    } catch (e) {
      this.error = `The map could not be loaded: ${e.message}`;
      this.update();
    }
  }

  get theme() { return this.getAttribute('theme') === 'light' ? 'light' : 'dark'; }

  /** Give the component a document (see validateAtlas in core.js for the format). A document with problems is refused whole. */
  setAtlas(doc) {
    const v = validateAtlas(doc);
    this.warnings = v.warnings;
    this.attrErrors = this.attrErrors.filter((m) => !m.startsWith('color='));
    this.stopCheck();
    this.check = null;
    this.compare = null;
    this._cmpKey = '';
    this.checkError = '';
    this._prov = null;
    this.selected = new Int32Array(0);
    this.query = null;
    this.neighbours = [];
    this.hover = -1;
    this.lasso = null;
    if (!v.ok) {
      this.atlas = null;
      this.base = null;
      this.grid = null;
      this.error = `The file has problems and was not drawn: ${v.errors.slice(0, 3).join('; ')}${v.errors.length > 3 ? `; and ${v.errors.length - 3} more` : ''}`;
    } else {
      this.error = '';
      this.doc = v.doc;
      this.base = this.atlas = buildAtlas(v.doc);
      this.grid = buildGrid(this.atlas);
      this.filters = { numbers: Object.create(null), categories: Object.create(null) };
      this.mask = null;
      this.visible = this.atlas.n;
      this.marksShown = new Set(this.atlas.marks.map((m) => m.name));
      let color = null;
      if (this.wantedColor === '') color = false; // asked for no colour
      else if (this.wantedColor !== null) {
        if (this.atlas.col(this.wantedColor)) color = this.wantedColor;
        else this.attrErrors.push(`color="${this.wantedColor}" is not a column of the file; ${this.atlas.columns.length ? `"${(this.atlas.columns.find((c) => c.type === 'number') || this.atlas.columns[0]).name}"` : 'no colour'} is used.`);
      }
      if (color === null && this.atlas.columns.length) color = (this.atlas.columns.find((c) => c.type === 'number') || this.atlas.columns[0]).name;
      this.colorBy = color === false ? null : color;
      this.spec = colorSpec(this.atlas, this.colorBy, { robust: this.robust });
      this.fitted = true;
      this.view = null;
    }
    this.build();
    this.update();
    this.resize();
    if (this._ro) { this._ro.disconnect(); this._ro.observe(this.root.querySelector('.stage')); }
  }

  /**
   * Change what is shown from script: { color, robust, size, tool, ghost, marks, filters, selected, query, view }.
   * Every value is checked first; one invalid value raises a RangeError and changes nothing.
   */
  set(values = {}) {
    if (values === null || typeof values !== 'object' || Array.isArray(values)) throw new RangeError('set() takes an object');
    const a = this.atlas, next = {};
    const needsMap = ['color', 'marks', 'filters', 'selected', 'query', 'view'];
    for (const [k, v] of Object.entries(values)) {
      if (!a && needsMap.includes(k)) throw new RangeError('there is no map to change yet');
      if (k === 'color') {
        if (v !== null && !a.col(v)) throw new RangeError(`there is no column ${JSON.stringify(v)}`);
        next.colorBy = v;
      } else if (k === 'robust' || k === 'ghost') {
        if (typeof v !== 'boolean') throw new RangeError(`${k} must be true or false`);
        next[k] = v;
      } else if (k === 'size') {
        if (typeof v !== 'number' || !(v >= SIZE.min && v <= SIZE.max)) throw new RangeError(`size must be a number from ${SIZE.min} to ${SIZE.max}`);
        next.size = v;
      } else if (k === 'tool') {
        if (!TOOLS.includes(v)) throw new RangeError(`tool must be one of ${TOOLS.join(', ')}`);
        next.tool = v;
      } else if (k === 'marks') {
        if (!Array.isArray(v) || v.some((m) => !a.marks.some((x) => x.name === m))) throw new RangeError(`marks must be a list of names from: ${a.marks.map((m) => m.name).join(', ') || '(none in this file)'}`);
        next.marksShown = new Set(v);
      } else if (k === 'filters') {
        next.filters = checkFilters(a, v);
      } else if (k === 'selected') {
        if (!Array.isArray(v)) throw new RangeError('selected must be a list of ids');
        const idx = v.map((id) => a.index(id));
        if (idx.some((i) => i < 0)) throw new RangeError('selected holds an id that is not on the map');
        next.selected = Int32Array.from(new Set(idx)).sort();
      } else if (k === 'query') {
        if (v !== null && !(v && typeof v === 'object' && Number.isFinite(v.x) && Number.isFinite(v.y))) throw new RangeError('query must be null or { x, y } with finite numbers');
        next.query = v === null ? null : { x: v.x, y: v.y, id: typeof v.id === 'string' ? v.id : 'query' };
      } else if (k === 'view') {
        if (v !== 'fit' && !(v && Number.isFinite(v.cx) && Number.isFinite(v.cy) && Number.isFinite(v.scale) && v.scale > 0)) throw new RangeError('view must be "fit" or { cx, cy, scale } with scale above zero');
        next.view = v;
      } else throw new RangeError(`unknown setting "${k}"`);
    }
    if (next.colorBy !== undefined) this.colorBy = next.colorBy;
    for (const k of ['robust', 'ghost', 'size', 'tool', 'marksShown', 'selected', 'query']) if (next[k] !== undefined) this[k] = next[k];
    if (next.filters !== undefined) { this.filters = next.filters; this.refilter(); }
    if (a && (next.colorBy !== undefined || next.robust !== undefined)) this.spec = colorSpec(a, this.colorBy, { robust: this.robust });
    if (next.query !== undefined || next.filters !== undefined) this.refreshNeighbours();
    if (next.view !== undefined) { if (next.view === 'fit') this.fitNow(); else { this.view = { ...next.view }; this.fitted = false; } }
    this.hover = -1;
    this.update();
    this.schedule(true, true);
    this.emit();
  }

  /** Select points by id: mode 'replace' (the default), 'add', 'remove' or 'toggle'. A list with an id that is not on the map is refused. */
  select(ids, mode = 'replace') {
    if (!this.atlas) throw new RangeError('there is no map to select from');
    if (!Array.isArray(ids)) throw new RangeError('select() takes a list of ids');
    const idx = ids.map((id) => this.atlas.index(id));
    if (idx.some((i) => i < 0)) throw new RangeError('select() was given an id that is not on the map');
    this.applySelection(Int32Array.from(new Set(idx)).sort(), mode);
  }

  /** Put a query on the map at a position; its nearest points (among those that pass the filters) are listed. null removes it. */
  setQuery(q) { this.set({ query: q }); }

  /** Show the whole map again. */
  reset() { if (this.atlas) { this.fitNow(); this.schedule(true, true); this.update(); } }

  record() {
    if (!this.doc) return null;
    if (!this._prov) this._prov = provenance(this.doc);
    return this.check ? { ...this._prov, check: summarizeCheck(this.check) } : this._prov;
  }

  /**
   * Check the map against the original space the file carries ("reference"). Options { k, points ('all' or a number),
   * budget, seed, pairs } as for fidelityRunner. The work is done in slices so that the page stays responsive. Resolves with
   * the summary of the result, or with null when it was stopped or replaced; rejects with a RangeError when it cannot be done
   * (no original space, bad options). When it is done the per-point results are columns of the map: map_overlap, map_trust and
   * map_continuity, and a 'chemspace-atlas-check' event carries the summary.
   */
  async runCheck(options = {}) {
    if (!this.base) throw new RangeError('there is no map to check');
    const runner = fidelityRunner(this.base, options);
    this.stopCheck();
    const mine = { runner, stopped: false };
    this.run = mine;
    this.checkError = '';
    this.update();
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let worked = 0; // time spent computing, not waiting for the page
    let chunk = 8;
    while (!runner.done) {
      if (mine.stopped) return null;
      const s0 = now();
      runner.step(chunk);
      const took = Math.max(1, now() - s0);
      worked += took;
      const target = typeof document !== 'undefined' && document.hidden ? 1000 : 30; // a hidden page gets one turn a second
      chunk = Math.max(1, Math.min(chunk * 16, Math.round(chunk * (target / took))));
      this.drawCheckStatus();
      await new Promise((r) => setTimeout(r, 0));
    }
    if (mine.stopped) return null;
    const result = runner.result();
    this._rate = (result.evaluated * runner.plan.stepsPerPoint) / Math.max(1, worked);
    this.finishCheck(result);
    return summarizeCheck(result);
  }

  /** Stop a check that is running; nothing is kept of it. */
  stopCheck() {
    if (this.run) { this.run.stopped = true; this.run = null; }
  }

  /** The summary of the last check, or null. */
  getCheck() { return this.check ? summarizeCheck(this.check) : null; }

  finishCheck(result) {
    this.run = null;
    this.check = result;
    this.checkK = result.k;
    this.atlas = withColumns(this.base, checkColumns(result));
    this.refreshColumns();
    if (Object.keys(this.filters.numbers).length || Object.keys(this.filters.categories).length) this.refilter();
    this.spec = colorSpec(this.atlas, this.colorBy, { robust: this.robust });
    this._cmpKey = '';
    this.update();
    this.schedule(true, true);
    this.dispatchEvent(new CustomEvent('chemspace-atlas-check', { detail: summarizeCheck(result) }));
    this.emit();
  }

  getState() {
    const a = this.atlas;
    return {
      colorBy: this.colorBy, robust: this.robust, size: this.size, tool: this.tool, ghost: this.ghost,
      view: this.view ? { ...this.view } : null,
      filters: { numbers: { ...this.filters.numbers }, categories: { ...this.filters.categories } },
      points: a ? a.n : 0, visible: this.visible,
      selected: a ? Array.from(this.selected, (i) => a.ids[i]) : [],
      hover: a && this.hover >= 0 ? a.ids[this.hover] : null,
      marks: a ? a.marks.map((m) => ({ name: m.name, label: m.label, n: m.indices.length, shown: this.marksShown.has(m.name) })) : [],
      query: this.query ? { ...this.query } : null,
      neighbours: a ? this.neighbours.map((n) => ({ id: a.ids[n.index], distance: n.distance })) : [],
      summary: a && this.selected.length ? summarizeSelection(a, this.selected) : null,
      check: this.check ? summarizeCheck(this.check) : null,
      compare: this.compare ? { id: this.compare.id, k: this.compare.k, shared: this.compare.shared, overlap: this.compare.overlap, original: this.compare.original.map((o) => o.id), map: this.compare.map.map((o) => o.id) } : null,
      warnings: this.warnings,
    };
  }

  // ---- building ----------------------------------------------------------------------------------------------------

  build() {
    this.built = true;
    const a = this.atlas;
    const title = a && a.title ? a.title : 'Map';
    const colorOptions = a ? this.colorOptionsHtml() : '';
    const ks = CHECK_KS.filter((k) => a && 2 * k < a.n);
    const filters = a ? a.columns.map((c, k) => this.filterBlock(c, k)).join('') : '';
    const marks = a ? a.marks.map((m, k) => `<label><input type="checkbox" data-mark="${esc(m.name)}" checked> <span data-glyph="${k}"></span> ${esc(m.label)} (${m.indices.length})</label>`).join('') : '';
    this.root.innerHTML = `<style>${CSS}</style>
      <div class="card">
        <header><h3>${esc(title)}</h3><span class="sub" data-sub></span></header>
        <div class="err" role="alert" data-err></div>
        <div class="warn" data-warn></div>
        <div class="bar" data-ctl>
          <label>Colour by <select data-color aria-label="Colour the points by">${colorOptions}</select></label>
          <label><input type="checkbox" data-robust> use the 2nd to 98th percentile</label>
          <label>Point size <input type="range" data-size min="${SIZE.min}" max="${SIZE.max}" step="${SIZE.step}" value="${this.size}" aria-label="Point size"></label>
          <label><input type="checkbox" data-ghost checked> show points that fail a filter, faintly</label>
        </div>
        <div class="bar" data-ctl role="group" aria-label="Tools">
          <button type="button" class="btn" data-tool="move" aria-pressed="true">Move</button>
          <button type="button" class="btn" data-tool="lasso" aria-pressed="false">Lasso</button>
          <button type="button" class="btn" data-zoom="in" aria-label="Zoom in">+</button>
          <button type="button" class="btn" data-zoom="out" aria-label="Zoom out">−</button>
          <button type="button" class="btn" data-reset>Show all</button>
          <button type="button" class="btn" data-clear>Clear selection</button>
        </div>
        <div class="legend" data-legend data-ctl></div>
        <div class="stage move" data-stage tabindex="0" role="group" aria-label="Map. Arrow keys move from point to point, Enter selects the point, plus and minus zoom, shift with an arrow pans, Escape clears the selection.">
          <canvas data-base role="img"></canvas><canvas class="top" data-top aria-hidden="true"></canvas>
        </div>
        <div class="hint" data-ctl>Drag to move the map, hold Ctrl or Cmd and scroll (or pinch on a trackpad) to zoom, double-click to zoom in, or use + and \u2212. In Lasso mode drag round the points to select; Shift adds, Alt removes.</div>
        <div class="at" aria-live="polite" data-at></div>
        <div class="readout" data-readout data-ctl></div>
        <fieldset data-marks data-ctl ${a && a.marks.length ? '' : 'hidden'}><legend>Marked</legend>${marks}</fieldset>
        <details data-ctl><summary>Filters</summary><div data-filters>${filters}</div><button type="button" class="btn" data-clearfilters>Clear filters</button><div class="err" data-ferr></div></details>
        <h4 data-ctl>Selection</h4>
        <div data-sel data-ctl></div>
        <details data-ctl><summary>Query</summary>
          <div class="bar"><label>x <input type="number" step="any" data-qx></label><label>y <input type="number" step="any" data-qy></label>
          <button type="button" class="btn" data-qgo>Place on the map</button><button type="button" class="btn" data-qoff>Remove</button><button type="button" class="btn" data-qsel>At the centre of the selection</button></div>
          <div data-q class="hint"></div></details>
        <details data-ctl data-checkd><summary>Check the map against the original space</summary>
          <div data-chk-head></div>
          <div class="bar" data-chk-ctl>
            <label>Neighbours (k) <select data-ck aria-label="Number of neighbours to compare">${ks.map((k) => `<option value="${k}"${k === this.checkK ? ' selected' : ''}>${k}</option>`).join('')}</select></label>
            <label>Points to check <select data-cpoints aria-label="Which points to check"><option value="">a sample (a few seconds)</option><option value="all">all of them</option></select></label>
            <button type="button" class="btn" data-crun>Run the check</button><button type="button" class="btn" data-cstop hidden>Stop</button>
          </div>
          <div class="hint" aria-live="polite" data-chk-status></div>
          <div class="err" data-chk-err></div>
          <div data-chk-result></div>
          <div data-compare></div></details>
        <details data-ctl data-recd><summary>Record of what is shown</summary><pre class="rec" data-rec></pre></details>
        <p class="note" data-note></p>
      </div>`;
    const $ = (q) => this.root.querySelector(q);
    this.cBase = $('[data-base]');
    this.cTop = $('[data-top]');
    this.stage = $('[data-stage]');
    if (!a) return;
    $('[data-color]').addEventListener('change', (e) => this.set({ color: e.target.value === '' ? null : e.target.value }));
    $('[data-robust]').addEventListener('change', (e) => this.set({ robust: e.target.checked }));
    $('[data-size]').addEventListener('input', (e) => this.set({ size: Number(e.target.value) }));
    $('[data-ghost]').addEventListener('change', (e) => this.set({ ghost: e.target.checked }));
    this.root.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => this.set({ tool: b.dataset.tool })));
    this.root.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => this.zoomBy(b.dataset.zoom === 'in' ? 1.6 : 1 / 1.6)));
    $('[data-reset]').addEventListener('click', () => this.reset());
    $('[data-clear]').addEventListener('click', () => this.applySelection(new Int32Array(0), 'replace'));
    this.root.querySelectorAll('[data-mark]').forEach((c) => c.addEventListener('change', () => this.set({ marks: [...this.root.querySelectorAll('[data-mark]')].filter((x) => x.checked).map((x) => x.dataset.mark) })));
    $('[data-filters]').addEventListener('input', () => this.readFilters());
    $('[data-filters]').addEventListener('change', () => this.readFilters());
    $('[data-clearfilters]').addEventListener('click', () => this.set({ filters: {} }));
    $('[data-qgo]').addEventListener('click', () => {
      const x = Number($('[data-qx]').value), y = Number($('[data-qy]').value);
      if ($('[data-qx]').value === '' || $('[data-qy]').value === '' || !Number.isFinite(x) || !Number.isFinite(y)) { $('[data-q]').textContent = 'Give both x and y as numbers.'; return; }
      this.set({ query: { x, y } });
    });
    $('[data-qoff]').addEventListener('click', () => this.set({ query: null }));
    $('[data-qsel]').addEventListener('click', () => {
      if (!this.selected.length) { $('[data-q]').textContent = 'Select some points first.'; return; }
      const c = summarizeSelection(this.atlas, this.selected).centroid;
      this.set({ query: { x: c[0], y: c[1], id: 'centre of the selection' } });
    });
    $('[data-recd]').addEventListener('toggle', () => this.drawRecord());
    if (a.reference) {
      $('[data-crun]').addEventListener('click', () => {
        const pts = $('[data-cpoints]').value;
        this.runCheck({ k: Number($('[data-ck]').value), points: pts === 'all' ? 'all' : null }).catch((e) => { this.checkError = e.message; this.drawCheckStatus(); });
      });
      $('[data-cstop]').addEventListener('click', () => { this.stopCheck(); this.update(); });
      $('[data-ck]').addEventListener('change', (e) => { this.checkK = Number(e.target.value); this._cmpKey = ''; this.update(); });
      $('[data-cpoints]').addEventListener('change', (e) => { this.checkPoints = e.target.value; this.drawCheckStatus(); });
      $('[data-chk-result]').addEventListener('click', (e) => { const b = e.target.closest('[data-colorby]'); if (b) this.set({ color: b.dataset.colorby }); });
    }
    this.wirePointer();
    this.syncFiltersUI();
  }

  colorOptionsHtml() {
    const a = this.atlas;
    return `<option value="">no colour</option>${a.columns.map((c) => `<option value="${esc(c.name)}">${esc(c.label)}${c.unit ? ` (${esc(c.unit)})` : ''}</option>`).join('')}`;
  }

  /** After the per-point results of a check became columns: the colour menu and the filters list them too. */
  refreshColumns() {
    const a = this.atlas, $ = (q) => this.root.querySelector(q);
    $('[data-color]').innerHTML = this.colorOptionsHtml();
    $('[data-filters]').innerHTML = a.columns.map((c, k) => this.filterBlock(c, k)).join('');
    this.syncFiltersUI();
  }

  filterBlock(c, k) {
    if (c.type === 'number') {
      const missing = c.values.some((v) => Number.isNaN(v));
      return `<fieldset data-fcol="${k}"><legend>${esc(c.label)}${c.unit ? ` (${esc(c.unit)})` : ''}</legend>
        <label>from <input type="number" step="any" data-fmin aria-label="${esc(c.label)}, lowest value kept"></label>
        <label>to <input type="number" step="any" data-fmax aria-label="${esc(c.label)}, highest value kept"></label>
        ${missing ? '<label><input type="checkbox" data-fmiss checked> keep points without a value</label>' : ''}</fieldset>`;
    }
    const missing = c.codes.some((v) => v < 0);
    return `<fieldset data-fcol="${k}"><legend>${esc(c.label)}</legend>
      ${c.categories.map((cat, j) => `<label><input type="checkbox" data-fcat="${j}" checked> ${esc(cat)}</label>`).join('')}
      ${missing ? '<label><input type="checkbox" data-fmiss checked> no value</label>' : ''}</fieldset>`;
  }

  /** The filter the controls show, as a spec for checkFilters. */
  readFilters() {
    const a = this.atlas;
    const spec = { numbers: {}, categories: {} };
    for (const fs of this.root.querySelectorAll('[data-fcol]')) {
      const c = a.columns[Number(fs.dataset.fcol)];
      const miss = fs.querySelector('[data-fmiss]');
      const keepMissing = miss ? miss.checked : true;
      if (c.type === 'number') {
        const lo = fs.querySelector('[data-fmin]').value, hi = fs.querySelector('[data-fmax]').value;
        if (lo === '' && hi === '' && keepMissing) continue;
        spec.numbers[c.name] = { missing: keepMissing };
        if (lo !== '') spec.numbers[c.name].min = Number(lo);
        if (hi !== '') spec.numbers[c.name].max = Number(hi);
      } else {
        const boxes = [...fs.querySelectorAll('[data-fcat]')];
        if (boxes.every((b) => b.checked) && keepMissing) continue;
        spec.categories[c.name] = { values: boxes.filter((b) => b.checked).map((b) => c.categories[Number(b.dataset.fcat)]), missing: keepMissing };
      }
    }
    const ferr = this.root.querySelector('[data-ferr]');
    try {
      this.filters = checkFilters(a, spec);
      ferr.textContent = '';
    } catch (e) {
      ferr.textContent = `${e.message}; the filters that were in force stay.`;
      return;
    }
    this.refilter();
    this.refreshNeighbours();
    this.update();
    this.schedule(true, true);
    this.emit();
  }

  /** Make the filter controls show this.filters. */
  syncFiltersUI() {
    const a = this.atlas;
    if (!a) return;
    for (const fs of this.root.querySelectorAll('[data-fcol]')) {
      const c = a.columns[Number(fs.dataset.fcol)];
      const miss = fs.querySelector('[data-fmiss]');
      if (c.type === 'number') {
        const f = this.filters.numbers[c.name];
        fs.querySelector('[data-fmin]').value = f && f.min !== null ? String(f.min) : '';
        fs.querySelector('[data-fmax]').value = f && f.max !== null ? String(f.max) : '';
        if (miss) miss.checked = f ? f.missing : true;
      } else {
        const f = this.filters.categories[c.name];
        fs.querySelectorAll('[data-fcat]').forEach((b) => { b.checked = f ? f.values.includes(c.categories[Number(b.dataset.fcat)]) : true; });
        if (miss) miss.checked = f ? f.missing : true;
      }
    }
  }

  refilter() {
    const none = Object.keys(this.filters.numbers).length === 0 && Object.keys(this.filters.categories).length === 0;
    if (none) { this.mask = null; this.visible = this.atlas.n; } else { const r = applyFilters(this.atlas, this.filters); this.mask = r.mask; this.visible = r.count; }
    this.syncFiltersUI();
  }

  refreshNeighbours() {
    this.neighbours = this.query && this.atlas ? nearestK(this.atlas, this.grid, this.query.x, this.query.y, NEIGHBOURS, this.mask) : [];
  }

  // ---- geometry and drawing ----------------------------------------------------------------------------------------

  fitNow() {
    if (!this.w) { this.view = null; this.fitted = true; return; }
    this.view = fitView(this.atlas.extent, this.w, this.h, 24);
    this.fitted = true;
  }

  resize() {
    if (!this.atlas || !this.stage) return;
    const cssW = Math.round(this.stage.clientWidth);
    if (cssW < 50) return;
    const cssH = Math.round(Math.min(560, Math.max(300, cssW * 0.62)));
    this.stage.style.height = `${cssH}px`;
    const dpr = Math.max(1, Math.min(3, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1));
    for (const c of [this.cBase, this.cTop]) { c.width = Math.round(cssW * dpr); c.height = Math.round(cssH * dpr); }
    this.ctxB = this.cBase.getContext('2d');
    this.ctxT = this.cTop.getContext('2d');
    this.ctxB.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctxT.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = cssW; this.h = cssH;
    if (this.fitted || !this.view) this.fitNow();
    this.schedule(true, true);
  }

  schedule(base, over) {
    if (base) this._dirty.base = true;
    if (over) this._dirty.over = true;
    if (this._raf || typeof requestAnimationFrame !== 'function') return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.paint(); });
  }

  paint() {
    if (!this.atlas || !this.w || !this.view || !this.ctxB) return;
    const common = { w: this.w, h: this.h, atlas: this.atlas, view: this.view, mask: this.mask, theme: this.theme, size: this.size };
    if (this._dirty.base) { this._dirty.base = false; drawBase(this.ctxB, { ...common, spec: this.spec, ghost: this.ghost }); }
    if (this._dirty.over) {
      this._dirty.over = false;
      const th = THEMES[this.theme];
      const marks = this.atlas.marks.map((m, k) => ({ m, k })).filter(({ m }) => this.marksShown.has(m.name)).map(({ m, k }) => ({ indices: m.indices, shape: markShape(k), color: th.marks[k % th.marks.length] }));
      drawOverlay(this.ctxT, { ...common, selected: this.selected, marks, query: this.query, neighbours: this.neighbours.map((n) => n.index), compare: this.compare ? { from: this.compare.index, original: this.compare.original.map((o) => o.index), map: this.compare.map.map((o) => o.index) } : null, hover: this.hover, lasso: this.lasso });
    }
  }

  zoomBy(factor, sx = null, sy = null) {
    if (!this.view) return;
    const r = plotRect(this.w, this.h);
    const fit = fitView(this.atlas.extent, this.w, this.h, 24);
    this.view = zoomAt(this.view, factor, sx ?? (r.x0 + r.x1) / 2, sy ?? (r.y0 + r.y1) / 2, this.w, this.h, { min: fit.scale * 0.5, max: fit.scale * 5000 });
    this.fitted = false;
    this.schedule(true, true);
  }

  // ---- pointer and keyboard ----------------------------------------------------------------------------------------

  wirePointer() {
    const top = this.cTop, stage = this.stage;
    const at = (e) => { const r = top.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let drag = null;
    top.addEventListener('pointerdown', (e) => {
      if (!this.view || e.button > 0) return;
      stage.focus({ preventScroll: true });
      const [sx, sy] = at(e);
      top.setPointerCapture(e.pointerId);
      const mode = e.shiftKey ? 'add' : e.altKey ? 'remove' : 'replace';
      drag = { sx, sy, view: { ...this.view }, moved: false, mode };
      if (this.tool === 'lasso') { drag.poly = [sx, sy]; this.lasso = drag.poly; }
    });
    top.addEventListener('pointermove', (e) => {
      const [sx, sy] = at(e);
      if (drag) {
        if (Math.hypot(sx - drag.sx, sy - drag.sy) > 3) drag.moved = true;
        if (this.tool === 'lasso') {
          const p = drag.poly;
          if (Math.hypot(sx - p[p.length - 2], sy - p[p.length - 1]) >= 3 && p.length < 4000) p.push(sx, sy);
          this.schedule(false, true);
        } else if (drag.moved) {
          this.view = panView(drag.view, sx - drag.sx, sy - drag.sy);
          this.fitted = false;
          this.schedule(true, true);
        }
        return;
      }
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') this.hoverAt(sx, sy);
    });
    const finish = (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      const [sx, sy] = at(e);
      if (this.tool === 'lasso' && d.moved && d.poly.length >= 6) {
        const poly = [];
        for (let k = 0; k < d.poly.length; k += 2) poly.push(...toMap(this.view, this.w, this.h, d.poly[k], d.poly[k + 1]));
        this.lasso = null;
        this.applySelection(selectPolygon(this.atlas, poly, this.mask), d.mode);
      } else if (!d.moved) {
        this.lasso = null;
        const near = this.pickAt(sx, sy);
        if (near >= 0) this.applySelection(Int32Array.of(near), d.mode === 'replace' ? 'replace' : d.mode === 'remove' ? 'remove' : 'toggle');
        else if (d.mode === 'replace') this.applySelection(new Int32Array(0), 'replace');
        else this.schedule(false, true);
      } else {
        this.lasso = null;
        this.schedule(false, true);
        this.emit();
      }
    };
    top.addEventListener('pointerup', finish);
    top.addEventListener('pointercancel', () => { drag = null; this.lasso = null; this.schedule(false, true); });
    top.addEventListener('pointerleave', () => { if (!drag && this.hover >= 0) { this.hover = -1; this.schedule(false, true); this.drawAt(); } });
    top.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !this.view) return;
      e.preventDefault();
      const [sx, sy] = at(e);
      this.zoomBy(Math.exp(-e.deltaY * 0.01), sx, sy);
    }, { passive: false });
    top.addEventListener('dblclick', (e) => { const [sx, sy] = at(e); this.zoomBy(2, sx, sy); });
    stage.addEventListener('keydown', (e) => this.key(e));
  }

  /** The point nearest to a screen position among those that pass the filters, within 12 pixels, or -1. */
  pickAt(sx, sy) {
    if (!this.view) return -1;
    const [mx, my] = toMap(this.view, this.w, this.h, sx, sy);
    const r = nearestK(this.atlas, this.grid, mx, my, 1, this.mask, 12 / this.view.scale);
    return r.length ? r[0].index : -1;
  }

  hoverAt(sx, sy) {
    const i = this.pickAt(sx, sy);
    if (i !== this.hover) { this.hover = i; this.schedule(false, true); this.drawAt(); }
  }

  key(e) {
    if (!this.view) return;
    const dirs = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (e.key in dirs) {
      e.preventDefault();
      const [dx, dy] = dirs[e.key];
      if (e.shiftKey) { this.view = panView(this.view, -dx * 60, dy * 60); this.fitted = false; this.schedule(true, true); return; }
      let from = this.hover;
      if (from < 0) {
        const first = nearestK(this.atlas, this.grid, this.view.cx, this.view.cy, 1, this.mask);
        if (first.length) { this.hover = first[0].index; this.keepInView(); this.schedule(false, true); this.drawAt(); }
        return;
      }
      const next = hop(this.atlas, this.grid, from, dx, dy, this.mask);
      if (next >= 0) { this.hover = next; this.keepInView(); this.schedule(false, true); this.drawAt(); }
    } else if (e.key === '+' || e.key === '=') { e.preventDefault(); this.zoomBy(1.6); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); this.zoomBy(1 / 1.6); }
    else if (e.key === '0') { e.preventDefault(); this.reset(); }
    else if (e.key === 'Enter' || e.key === ' ') { if (this.hover >= 0) { e.preventDefault(); this.applySelection(Int32Array.of(this.hover), 'toggle'); } }
    else if (e.key === 'Escape') { this.lasso = null; this.applySelection(new Int32Array(0), 'replace'); }
  }

  /** Move the view, not the zoom, if the point under the keyboard cursor has left the plot area. */
  keepInView() {
    const [sx, sy] = toScreen(this.view, this.w, this.h, this.atlas.x[this.hover], this.atlas.y[this.hover]);
    const r = plotRect(this.w, this.h);
    if (sx < r.x0 + 20 || sx > r.x1 - 20 || sy < r.y0 + 20 || sy > r.y1 - 20) {
      this.view = { cx: this.atlas.x[this.hover], cy: this.atlas.y[this.hover], scale: this.view.scale };
      this.fitted = false;
      this.schedule(true, true);
    }
  }

  applySelection(indices, mode) {
    this.selected = mergeSelection(this.selected, indices, mode);
    this.update();
    this.schedule(false, true);
    this.emit();
  }

  emit() {
    if (!this.atlas) return;
    this.dispatchEvent(new CustomEvent('chemspace-atlas-change', { detail: { colorBy: this.colorBy, visible: this.visible, selected: this.selected.length, tool: this.tool, query: this.query ? { ...this.query } : null } }));
  }

  // ---- text and readouts -------------------------------------------------------------------------------------------

  update() {
    const $ = (q) => this.root.querySelector(q);
    if (!this.built) return;
    const errs = [this.error, ...this.attrErrors].filter(Boolean);
    $('[data-err]').innerHTML = errs.map(esc).join('<br>');
    $('[data-warn]').textContent = this.warnings.join(' ');
    const has = !!this.atlas;
    for (const el of this.root.querySelectorAll('[data-ctl], .stage')) el.hidden = !has;
    $('[data-sub]').textContent = has ? `${this.atlas.n} points${this.visible !== this.atlas.n ? `, ${this.visible} pass the filters` : ''}` : '';
    if (!has) { $('[data-at]').textContent = ''; return; }
    const a = this.atlas;
    $('[data-color]').value = this.colorBy ?? '';
    const colorCol = this.colorBy ? a.col(this.colorBy) : null;
    const robust = $('[data-robust]');
    robust.checked = this.robust;
    robust.parentElement.hidden = !(colorCol && colorCol.type === 'number');
    $('[data-size]').value = String(this.size);
    $('[data-ghost]').checked = this.ghost;
    this.root.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === this.tool)));
    this.stage.className = `stage ${this.tool}`;
    this.root.querySelectorAll('[data-mark]').forEach((c) => { c.checked = this.marksShown.has(c.dataset.mark); });
    const th = THEMES[this.theme];
    this.root.querySelectorAll('[data-glyph]').forEach((g) => { const k = Number(g.dataset.glyph); g.textContent = GLYPH[markShape(k)]; g.style.color = th.marks[k % th.marks.length]; });
    $('[data-clear]').disabled = this.selected.length === 0;
    this.drawLegend();
    this.cBase.setAttribute('aria-label', describeMap({ atlas: a, colorBy: this.colorBy, visible: this.visible, selected: this.selected.length, marksShown: a.marks.filter((m) => this.marksShown.has(m.name)).map((m) => m.label) }));
    this.updateCompare();
    this.drawReadout();
    this.drawSelection();
    this.drawQuery();
    this.drawAt();
    this.drawCheck();
    this.drawRecord();
  }

  /** With exactly one point selected and an original space in the file, compare that point's two neighbourhoods. */
  updateCompare() {
    const a = this.atlas;
    const want = a && a.reference && this.selected.length === 1 ? this.selected[0] : -1;
    const key = want < 0 ? '' : `${want}:${this.checkK}`;
    if (key === this._cmpKey) return;
    this._cmpKey = key;
    this.compare = null;
    if (want >= 0) { try { this.compare = comparePoint(a, want, this.checkK); } catch (_) { this.compare = null; } }
    this.schedule(false, true);
  }

  drawCheck() {
    const $ = (q) => this.root.querySelector(q);
    const a = this.base;
    if (!a) return;
    const ref = a.reference;
    const note = $('[data-note]');
    const given = 'The positions are taken as given. Distances and clusters on a map made by an embedding are not distances in the original space.';
    if (!ref) {
      $('[data-chk-head]').innerHTML = '<p class="hint">This file has no original space, so the page cannot say how far the map keeps the neighbours of the points. Add a "reference" to the file: a row of numbers for each point, or the bits of its fingerprint (the README shows how).</p>';
      $('[data-chk-ctl]').hidden = true;
      $('[data-chk-status]').textContent = '';
      $('[data-chk-result]').innerHTML = '';
      $('[data-compare]').innerHTML = '';
      note.textContent = `${given} This file does not carry the original space, so they are not checked.`;
      return;
    }
    const what = ref.kind === 'bits' ? `fingerprints of ${ref.size} bits` : `${ref.size} number${ref.size === 1 ? '' : 's'} for each point${ref.scale === 'standardize' ? ', each scaled to mean 0 and standard deviation 1' : ''}`;
    $('[data-chk-head]').innerHTML = `<p>The original space${ref.label ? ` (${esc(ref.label)})` : ''}: ${esc(what)}, compared by ${esc(METRIC_TEXT[ref.metric])}. The check asks, for each point, whether the points nearest to it in that space are also the points nearest to it on the map.</p>`;
    $('[data-chk-ctl]').hidden = false;
    this.drawCheckStatus();
    const r = this.check;
    const dec = (v, d) => (v === null || v === undefined ? 'n/a' : v.toFixed(d));
    const withError = (o, d, ds = d) => `${dec(o.mean, d)}${o.se !== null ? ` \u00b1 ${dec(o.se, ds)}` : ''}`;
    if (!r) {
      $('[data-chk-result]').innerHTML = '';
      note.textContent = `${given} The map has not been checked yet: run the check above to see how far it keeps the neighbours.`;
    } else {
      const k = r.k;
      const names = { overlap: 'map_overlap', trust: 'map_trust', continuity: 'map_continuity' };
      const rows = [
        ['Neighbour overlap', withError(r.overlap, 3), `The share of a point\u2019s ${k} nearest points in the original space that are also among its ${k} nearest on the map. A map with the positions shuffled would score about ${dec(r.baseline.overlap, 4)}.`],
        ['Trustworthiness', withError(r.trust, 4, 5), `How few false neighbours the map invents. A point on the map next to a point that is far away in the original space costs more the further down the original list that point was. 1 is none.`],
        ['Continuity', withError(r.continuity, 4, 5), `The same for neighbours the map lost: a near point in the original space that the map put far away costs more the further down the map list it fell. 1 is none.`],
        ['Rank correlation of distances', dec(r.spearman.rho, 3), `Spearman correlation between the distance in the original space and on the map, over ${r.spearman.pairs} ${r.spearman.exact ? 'pairs of points (all of them)' : `pairs of points drawn at random (seed ${r.spearman.seed})`}. 1 means far stays far and near stays near.`],
      ];
      const tied = r.ties.original || r.ties.map;
      $('[data-chk-result]').innerHTML = `<dl class="chk">${rows.map((x) => `<div><dt>${esc(x[0])}</dt><dd class="val">${esc(x[1])}</dd><dd class="hint">${esc(x[2])}</dd></div>`).join('')}</dl>
        <p class="hint">${r.sampled ? `Checked ${r.evaluated} of ${r.n} points, a sample drawn with seed ${r.seed}; the \u00b1 is one standard error of the mean. The points that were not checked have no value in the new colour columns; "all of them" in the choice above checks every point.` : `Checked all ${r.n} points, so the numbers are exact.`}${tied ? ` For ${r.ties.original} of the points checked the ${k}th and the ${k + 1}th nearest in the original space were equally far, and for ${r.ties.map} on the map; the point earlier in the file counted as nearer.` : ''}</p>
        <div class="bar"><span>Colour the map by</span><button type="button" class="btn" data-colorby="${names.overlap}">neighbour overlap</button><button type="button" class="btn" data-colorby="${names.trust}">trustworthiness</button><button type="button" class="btn" data-colorby="${names.continuity}">continuity</button></div>`;
      note.textContent = `${given} The check above measured it over ${r.evaluated} of the ${r.n} points.`;
    }
    this.drawCompare();
  }

  drawCheckStatus() {
    const $ = (q) => this.root.querySelector(q);
    const st = $('[data-chk-status]');
    if (!st || !this.base || !this.base.reference) return;
    $('[data-chk-err]').textContent = this.checkError;
    const running = !!this.run;
    $('[data-crun]').hidden = running;
    $('[data-cstop]').hidden = !running;
    $('[data-ck]').disabled = running;
    $('[data-cpoints]').disabled = running;
    if (running) {
      const { done, total } = this.run.runner.progress();
      st.innerHTML = `<progress max="${total}" value="${done}"></progress> Checked ${done} of ${total} points`;
      return;
    }
    let plan;
    try { plan = checkPlan(this.base, { k: Number($('[data-ck]').value) || NEIGHBOURS, points: $('[data-cpoints]').value === 'all' ? 'all' : null }); } catch (e) { st.textContent = e.message; return; }
    if (!plan.available) { st.textContent = plan.reason; $('[data-crun]').disabled = true; return; }
    $('[data-crun]').disabled = false;
    const eta = this._rate ? `, about ${Math.max(1, Math.round(plan.steps / this._rate / 1000))} s on this device` : '';
    st.textContent = plan.all ? `Will check all ${plan.n} points${eta}.` : `Will check ${plan.points} of ${plan.n} points, a sample${eta}. The numbers then carry a standard error.`;
  }

  drawCompare() {
    const el = this.root.querySelector('[data-compare]');
    if (!el) return;
    const c = this.compare;
    if (!this.base.reference) { el.innerHTML = ''; return; }
    if (!c) { el.innerHTML = '<p class="hint">Select one point to see its nearest points in the original space next to its nearest on the map. The map shows a line to each of the first, a ring round each of the second.</p>'; return; }
    const f = (v) => esc(formatNumber(v));
    const rowsA = c.original.map((o, p) => `<tr><td>${p + 1}</td><td>${esc(o.id)}</td><td>${f(o.reference)}</td><td>${f(o.map)}</td><td>${o.shared ? 'yes' : `no, number ${o.rank}`}</td></tr>`).join('');
    const rowsB = c.map.map((o, p) => `<tr><td>${p + 1}</td><td>${esc(o.id)}</td><td>${f(o.map)}</td><td>${f(o.reference)}</td><td>${o.shared ? 'yes' : `no, number ${o.rank}`}</td></tr>`).join('');
    el.innerHTML = `<h4>${esc(c.id)}: ${c.shared} of its ${c.k} nearest points in the original space are also among its ${c.k} nearest on the map</h4>
      <div class="bar" style="align-items:flex-start">
      <div><table><caption class="hint">Nearest in the original space</caption><thead><tr><th>#</th><th>id</th><th>original distance</th><th>map distance</th><th>also nearest on the map?</th></tr></thead><tbody>${rowsA}</tbody></table></div>
      <div><table><caption class="hint">Nearest on the map</caption><thead><tr><th>#</th><th>id</th><th>map distance</th><th>original distance</th><th>also nearest in the original space?</th></tr></thead><tbody>${rowsB}</tbody></table></div></div>
      ${c.ties.original || c.ties.map ? '<p class="hint">Some points were equally far at the edge of a list; the one earlier in the file counted as nearer.</p>' : ''}`;
  }

  drawLegend() {
    const L = legendFor(this.spec, this.theme, this.mask);
    const col = this.colorBy ? this.atlas.col(this.colorBy) : null;
    let s = '';
    if (L.kind === 'number') {
      s = L.domain ? `<span>${esc(col.label)}${col.unit ? ` (${esc(col.unit)})` : ''}</span><span>${esc(num(L.domain[0]))}${L.clipped.low ? ` or less (${L.clipped.low} points)` : ''} <i class="grad" style="background:${L.gradient}"></i> ${esc(num(L.domain[1]))}${L.clipped.high ? ` or more (${L.clipped.high} points)` : ''}</span>` : '<span>this column has no values</span>';
      if (L.missing.n) s += `<span><i style="background:${L.missing.color}"></i>${Object.values(CHECK_COLUMNS).includes(this.colorBy) ? 'not checked' : L.missing.label} (${L.missing.n})</span>`;
    } else if (L.kind === 'category') {
      s = L.items.map((it) => `<span><i style="background:${it.color}"></i>${esc(it.label)} (${it.n})</span>`).join('');
      if (L.missing.n) s += `<span><i style="background:${L.missing.color}"></i>${L.missing.label} (${L.missing.n})</span>`;
    }
    this.root.querySelector('[data-legend]').innerHTML = s;
  }

  drawAt() {
    const el = this.root.querySelector('[data-at]');
    if (!this.atlas) return;
    const a = this.atlas, i = this.hover;
    if (i < 0) { el.textContent = 'Point at a compound, or press an arrow key with the map selected.'; return; }
    const parts = [a.ids[i], `position ${formatNumber(a.x[i])}, ${formatNumber(a.y[i])}`];
    for (const c of a.columns) {
      if (c.type === 'number') { if (!Number.isNaN(c.values[i])) parts.push(`${c.label} ${formatNumber(c.values[i])}${c.unit ? ` ${c.unit}` : ''}`); } else if (c.codes[i] >= 0) parts.push(`${c.label} ${c.categories[c.codes[i]]}`);
    }
    const inMarks = a.marks.filter((m) => m.indices.includes(i)).map((m) => m.label);
    if (inMarks.length) parts.push(`marked: ${inMarks.join(', ')}`);
    if (this.selected.includes(i)) parts.push('selected');
    el.textContent = parts.join('; ');
  }

  drawReadout() {
    const a = this.atlas;
    const card = (label, v) => `<div>${esc(label)}<strong>${esc(v)}</strong></div>`;
    const visSel = this.mask === null ? this.selected.length : this.selected.reduce((s, i) => s + this.mask[i], 0);
    this.root.querySelector('[data-readout]').innerHTML = [
      card('points', String(a.n)), card('pass the filters', String(this.visible)),
      card('selected', this.selected.length === visSel ? String(this.selected.length) : `${this.selected.length} (${visSel} pass the filters)`),
      ...a.marks.map((m) => card(m.label, this.mask === null ? String(m.indices.length) : `${m.indices.reduce((s, i) => s + this.mask[i], 0)} of ${m.indices.length}`)),
    ].join('');
  }

  drawSelection() {
    const el = this.root.querySelector('[data-sel]');
    const a = this.atlas;
    if (!this.selected.length) { el.innerHTML = '<p class="hint">Nothing is selected. Click a point, or use the lasso.</p>'; return; }
    const S = summarizeSelection(a, this.selected);
    const cell = (c, st) => {
      if (c.type === 'number') return st.n ? `median ${esc(formatNumber(st.median))} (middle half ${esc(formatNumber(st.q1))} to ${esc(formatNumber(st.q3))}), range ${esc(formatNumber(st.min))} to ${esc(formatNumber(st.max))}${st.missing ? `, ${st.missing} without a value` : ''}` : `no values${st.missing ? `, ${st.missing} without` : ''}`;
      const top = [...st.counts].sort((p, q) => q.n - p.n || (p.category < q.category ? -1 : 1)).filter((x) => x.n > 0).slice(0, 3);
      return st.n ? `${top.map((x) => `${esc(x.category)} ${pct(x.share)}`).join(', ')}${st.missing ? `, ${st.missing} without a value` : ''}` : `no values${st.missing ? `, ${st.missing} without` : ''}`;
    };
    const rows = S.columns.map((c) => `<tr><th scope="row">${esc(c.label)}${c.unit ? ` (${esc(c.unit)})` : ''}</th><td>${cell(c, c.selection)}</td><td>${cell(c, c.all)}</td></tr>`).join('');
    const ids = Array.from(this.selected.subarray(0, IDS_SHOWN), (i) => a.ids[i]).join(', ');
    const one = this.compare ? ` ${this.compare.shared} of its ${this.compare.k} nearest points in the original space are also among its ${this.compare.k} nearest on the map (see "Check the map").` : '';
    el.innerHTML = `<p>${S.n} selected. Centre of the selection on the map: ${esc(formatNumber(S.centroid[0]))}, ${esc(formatNumber(S.centroid[1]))}.${esc(one)}</p>
      ${S.columns.length ? `<table><thead><tr><th></th><th>selection</th><th>all points</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
      <details><summary>The ids${S.n > IDS_SHOWN ? ` (the first ${IDS_SHOWN} of ${S.n}; getState() has all of them)` : ''}</summary><div class="ids">${esc(ids)}</div></details>`;
  }

  drawQuery() {
    const el = this.root.querySelector('[data-q]');
    const a = this.atlas;
    if (!this.query) { el.textContent = 'No query on the map. Give a position, or use the centre of the selection.'; return; }
    const col = this.colorBy ? a.col(this.colorBy) : null;
    const rows = this.neighbours.map((n) => `<tr><td>${esc(a.ids[n.index])}</td><td>${esc(formatNumber(n.distance))}</td>${col ? `<td>${col.type === 'number' ? esc(Number.isNaN(col.values[n.index]) ? 'n/a' : formatNumber(col.values[n.index])) : esc(col.codes[n.index] < 0 ? 'n/a' : col.categories[col.codes[n.index]])}</td>` : ''}</tr>`).join('');
    el.innerHTML = `<p>Query "${esc(this.query.id)}" at ${esc(formatNumber(this.query.x))}, ${esc(formatNumber(this.query.y))}. The ${this.neighbours.length} nearest points${this.mask ? ' that pass the filters' : ''}, by distance on the map (not in the original space):</p>
      <table><thead><tr><th>id</th><th>distance</th>${col ? `<th>${esc(col.label)}</th>` : ''}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  drawRecord() {
    const d = this.root.querySelector('[data-recd]');
    if (!d || !d.open) return;
    const r = this.record();
    this.root.querySelector('[data-rec]').textContent = r ? JSON.stringify(r, null, 1) : '';
  }
}

if (!customElements.get('chemspace-atlas')) customElements.define('chemspace-atlas', ChemspaceAtlas);
export { ChemspaceAtlas };
