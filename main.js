import { Stage } from './stage.js';
import { lineChart, dataTable, barRows, seriesColor, SHAPES, fmtInt, fmtNum, fmtTime } from './charts.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch (e) {
    throw new Error("Can't reach the Python server. Start it with: python app.py");
  }
  let json = {};
  try { json = await res.json(); } catch (e) { /* non-JSON error page */ }
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

const S = {
  meta: null, sorts: [], searches: [],
  algo: 'quick', data: [], target: null, run: null, seq: 0,
  same: null, sweep: null, search: null, cases: null, caseAlgo: 'quick', caseSizesTouched: false,
};
const UI = {
  sweep: { metric: 'time_us', scale: 'linear', view: 'chart', hidden: new Set() },
  search: { metric: 'comparisons', scale: 'linear', view: 'chart', hidden: new Set() },
  cases: { metric: 'comparisons', scale: 'linear', view: 'chart', hidden: new Set() },
  growth: { scale: 'log' },
};

// colour + marker follow the algorithm, never its rank
const slotOf = (key) => {
  const i = S.sorts.indexOf(key);
  return i >= 0 ? i : Math.max(0, S.searches.indexOf(key));
};
const colorOf = (key) => seriesColor(slotOf(key));
const shapeOf = (key) => SHAPES[slotOf(key) % SHAPES.length];
const nameOf = (key) => S.meta.algorithms[key].name;
const kindOf = (key) => S.meta.algorithms[key].kind;

// ------------------------------------------------------------- stage + UI
const stage = new Stage($('#stage'), {
  onChange: onStageChange,
  onPlayState(on) {
    const b = $('#b-play');
    b.classList.toggle('playing', on);
    $('#play-label').textContent = on ? 'Pause' : 'Play';
    b.setAttribute('aria-label', on ? 'Pause' : 'Play');
  },
});

function showError(msg) { const p = $('#form-error'); p.textContent = msg; p.hidden = !msg; }

function parseNumbers(text) {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) throw new Error('Enter at least one number.');
  const max = S.meta.limits.run_n;
  if (parts.length > max) throw new Error(`Use at most ${max} numbers so the animation stays readable (you entered ${parts.length}).`);
  return parts.map((p) => {
    const v = Number(p);
    if (!Number.isFinite(v)) throw new Error(`"${p}" is not a number. Separate numbers with commas or spaces.`);
    return v;
  });
}

function setData(arr) { S.data = arr; $('#data-input').value = arr.join(', '); }

function ensureTarget(force) {
  if (kindOf(S.algo) !== 'search') return true;
  const input = $('#target-input');
  let v = parseFloat(input.value);
  if (force || !Number.isFinite(v)) {
    v = S.data[Math.min(S.data.length - 1, Math.floor(S.data.length * 0.7))];
    input.value = v;
  }
  S.target = v;
  return true;
}

async function runCurrent() {
  const token = ++S.seq;
  showError('');
  const meta = S.meta.algorithms[S.algo];
  $('#target-field').hidden = meta.kind !== 'search';
  ensureTarget(false);
  const body = { algo: S.algo, data: S.data };
  if (meta.kind === 'search') body.target = S.target;
  let run;
  try { run = await api('/api/run', body); } catch (e) { showError(e.message); return; }
  if (token !== S.seq) return;
  S.run = run;
  renderHeader(run);
  stage.load(run);
}

const KEYS = {
  cmp: ['--c-cmp', 'Comparing'], swap: ['--c-swap', 'Swapping or writing'], pivot: ['--c-pivot', 'Pivot'],
  min: ['--c-pivot', 'Smallest so far'], sorted: ['--c-sorted', 'In its final position'],
  dim: ['--bar-dim', 'Outside the range'], mid: ['--c-mid', 'Middle'], found: ['--c-found', 'Found'],
  checked: ['--bar-dim', 'Already checked'], region: ['--region', 'Sorted so far (not final)'],
};
const KEY_SETS = {
  linear: ['cmp', 'checked', 'found'], binary: ['cmp', 'mid', 'dim', 'found'],
  bubble: ['cmp', 'swap', 'sorted'], selection: ['cmp', 'min', 'swap', 'sorted'],
  insertion: ['cmp', 'swap', 'region', 'sorted'], merge: ['cmp', 'swap', 'dim', 'sorted'],
  quick: ['cmp', 'swap', 'pivot', 'dim', 'sorted'], heap: ['cmp', 'swap', 'dim', 'sorted'],
};

function renderHeader(run) {
  const m = S.meta.algorithms[run.algo];
  $('#algo-title').textContent = m.name;
  $('#algo-summary').textContent = m.summary;
  const notice = $('#notice');
  if (run.autosorted) {
    notice.hidden = false;
    notice.textContent = `Binary search only works on sorted data, so your numbers were sorted first: ${run.start.join(', ')}`;
  } else notice.hidden = true;

  $('#key').innerHTML = KEY_SETS[run.algo].map((k) => `<li><i style="background:var(${KEYS[k][0]})"></i>${KEYS[k][1]}</li>`).join('');
  $('#pseudo').innerHTML = m.pseudocode.map((l) => `<li>${esc(l)}</li>`).join('');

  $('#mini-cx').innerHTML = [['Best case', m.best], ['Average case', m.average], ['Worst case', m.worst], ['Extra space', m.space]]
    .map(([k, v]) => `<tr><th scope="row">${k}</th><td>${esc(v)}</td></tr>`).join('');
  const pills = [];
  if (m.kind === 'sort') pills.push(m.stable ? 'Stable' : 'Not stable');
  pills.push(m.in_place ? 'In place' : 'Uses extra memory');
  if (m.needs_sorted) pills.push('Needs sorted data');
  $('#pills').innerHTML = pills.map((p) => `<span class="pill">${p}</span>`).join('');

  const s = run.stats;
  const rows = [['Comparisons', 'live-c', `0 <small>of ${fmtInt(s.comparisons)}</small>`]];
  if (m.kind === 'sort') {
    rows.push(['Swaps', 'live-s', `0 <small>of ${fmtInt(s.swaps)}</small>`]);
    rows.push(['Array writes', 'live-w', `0 <small>of ${fmtInt(s.writes)}</small>`]);
  }
  rows.push(['Elements', 'n', fmtInt(s.n)]);
  rows.push(['Run time', 't', fmtTime(s.time_us)]);
  if (run.algo === 'merge') rows.push(['Peak extra space', 'aux', `${fmtInt(s.peak_aux)} buffer cells`]);
  else if (run.algo === 'quick') rows.push(['Peak extra space', 'aux', `${fmtInt(s.peak_aux)} stack frames`]);
  else rows.push(['Peak extra space', 'aux', 'Constant']);
  if (m.kind === 'search') rows.push(['Result', 'res', run.result.found ? `Index ${run.result.index}` : 'Not found']);
  $('#stats').innerHTML = rows.map(([k, id, v]) => `<dt>${k}</dt><dd id="st-${id}">${v}</dd>`).join('');
  $('#stats-note').textContent = 'Run time is wall-clock Python including the cost of counting.';
}

function onStageChange(i) {
  const run = S.run;
  if (!run) return;
  const kind = run.kind;
  let text;
  if (i.k === 0) {
    text = kind === 'search'
      ? `Looking for ${run.target} in ${run.start.length} numbers. Press Play, or step through one operation at a time.`
      : `${run.start.length} numbers to sort. Press Play, or step through one operation at a time.`;
  } else if (i.atEnd && kind === 'sort') {
    text = `Sorted: ${fmtInt(run.stats.comparisons)} comparisons, ${fmtInt(run.stats.swaps)} swaps.`;
  } else text = i.msg;
  $('#narration').textContent = text;

  $$('#pseudo li').forEach((li, idx) => li.classList.toggle('active', i.step != null && idx === i.line));
  const set = (id, live, total) => { const e = $('#st-' + id); if (e) e.innerHTML = `${fmtInt(live)} <small>of ${fmtInt(total)}</small>`; };
  set('live-c', i.comparisons, run.stats.comparisons);
  set('live-s', i.swaps, run.stats.swaps);
  set('live-w', i.writes, run.stats.writes);

  const scrub = $('#scrub');
  scrub.max = i.total;
  scrub.value = i.k;
  $('#step-count').textContent = `Step ${fmtInt(i.k)} of ${fmtInt(i.total)}`;
  $('#b-reset').disabled = $('#b-prev').disabled = i.k === 0;
  $('#b-next').disabled = $('#b-end').disabled = i.atEnd;
}

// controls
$('#b-play').addEventListener('click', () => stage.toggle());
$('#b-next').addEventListener('click', () => stage.next());
$('#b-prev').addEventListener('click', () => stage.prev());
$('#b-reset').addEventListener('click', () => stage.reset());
$('#b-end').addEventListener('click', () => stage.end());
$('#speed').addEventListener('input', (e) => stage.setSpeed(+e.target.value));
$('#scrub').addEventListener('input', (e) => { stage.pause(); stage.seek(+e.target.value); });
document.addEventListener('keydown', (e) => {
  if ($('#view-visualize').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement.tagName)) return;
  if (e.key === ' ') { e.preventDefault(); stage.toggle(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); stage.next(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); stage.prev(); }
});

// data form
$('#data-form').addEventListener('submit', (e) => {
  e.preventDefault();
  try { setData(parseNumbers($('#data-input').value)); } catch (err) { showError(err.message); return; }
  if (kindOf(S.algo) === 'search') ensureTarget(!Number.isFinite(parseFloat($('#target-input').value)));
  runCurrent();
});
$('#btn-generate').addEventListener('click', async () => {
  const max = S.meta.limits.run_n;
  const n = Math.max(2, Math.min(max, parseInt($('#gen-n').value, 10) || 16));
  $('#gen-n').value = n;
  try {
    const g = await api('/api/generate', { kind: $('#gen-kind').value, n });
    setData(g.data);
    if (kindOf(S.algo) === 'search') ensureTarget(true);
    runCurrent();
  } catch (err) { showError(err.message); }
});
$('#btn-target').addEventListener('click', () => {
  $('#target-input').value = S.data[Math.floor(Math.random() * S.data.length)];
  ensureTarget(false);
  runCurrent();
});
$('#target-input').addEventListener('change', () => {
  const v = parseFloat($('#target-input').value);
  if (!Number.isFinite(v)) { showError('Enter a number to search for.'); return; }
  S.target = v;
  runCurrent();
});

function buildRail() {
  const groups = [['Searching', S.searches], ['Sorting', S.sorts]];
  $('#algo-groups').innerHTML = groups.map(([title, keys]) => `
    <div class="algo-group"><h3>${title}</h3><div>${keys.map((k) => {
    const m = S.meta.algorithms[k];
    return `<button type="button" class="algo" data-algo="${k}" aria-pressed="false"><span>${m.name.replace(' search', '').replace(' sort', '')}</span><small title="Average case">${esc(m.average)}</small></button>`;
  }).join('')}</div></div>`).join('');
  $$('.algo').forEach((b) => b.addEventListener('click', () => selectAlgo(b.dataset.algo)));
}
function selectAlgo(key) {
  S.algo = key;
  $$('.algo').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.algo === key)));
  runCurrent();
}

// ------------------------------------------------------------------ tabs
let theme = 'light';
const inited = { compare: false, complexity: false };
function switchView(name) {
  stage.pause();
  $$('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === name)));
  $$('.view').forEach((v) => { v.hidden = v.id !== 'view-' + name; });
  if (name === 'compare' && !inited.compare) { inited.compare = true; initCompare(); }
  if (name === 'complexity' && !inited.complexity) { inited.complexity = true; initComplexity(); }
  redraw();
}
$$('.tabs button').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));

function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  theme = t;
  try { localStorage.setItem('sortscope-theme', t); } catch (e) { /* storage unavailable */ }
  redraw();
}
$('#theme-toggle').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme
    || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

let rz;
window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(redraw, 120); });

// -------------------------------------------------------------- helpers
function fillKinds(sel) { sel.innerHTML = Object.entries(S.meta.input_kinds).map(([k, l]) => `<option value="${k}">${l}</option>`).join(''); }
function bindSeg(id, onPick) {
  const root = $(id);
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('button', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    onPick(b.dataset.v);
  });
}
function buildMetricSeg(id, metrics, current, onPick) {
  const root = $(id);
  root.innerHTML = Object.entries(metrics).map(([k, label]) =>
    `<button type="button" data-v="${k}" aria-pressed="${k === current}">${esc(label)}</button>`).join('');
  root.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('button', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    onPick(b.dataset.v);
  };
}
function parseSizes(text, max) {
  const parts = text.split(/[\s,;]+/).filter(Boolean).map(Number);
  if (!parts.length || parts.length > 8 || parts.some((n) => !Number.isInteger(n) || n < 1 || n > max)) {
    throw new Error(`Sizes must be 1 to 8 whole numbers between 1 and ${fmtInt(max)}, separated by commas.`);
  }
  return parts;
}
async function busy(form, host, fn) {
  const btn = $('button[type="submit"]', form);
  btn.disabled = true;
  if (host) host.innerHTML = '<p class="loading">Running in Python…</p>';
  try { await fn(); } finally { btn.disabled = false; }
}
function chartView(host, ui, base, o) {
  if (ui.view === 'table') dataTable(host, { ...base, fmt: o.fmt });
  else lineChart(host, { ...base, ...o, log: ui.scale === 'log', hidden: ui.hidden });
}
const isVisible = (id) => !$(id).hidden;

// ---------------------------------------------------------------- compare
function initCompare() {
  fillKinds($('#same-kind')); fillKinds($('#sweep-kind'));
  bindSeg('#sweep-scale', (v) => { UI.sweep.scale = v; renderSweep(); });
  bindSeg('#sweep-view', (v) => { UI.sweep.view = v; renderSweep(); });
  bindSeg('#search-scale', (v) => { UI.search.scale = v; renderSearch(); });
  bindSeg('#search-view', (v) => { UI.search.view = v; renderSearch(); });

  $('#same-form').addEventListener('submit', (e) => { e.preventDefault(); runSame({ n: parseInt($('#same-n').value, 10), kind: $('#same-kind').value }); });
  $('#same-mine').addEventListener('click', () => runSame({ data: S.data }));
  $('#sweep-form').addEventListener('submit', (e) => { e.preventDefault(); runSweep(); });
  $('#search-form').addEventListener('submit', (e) => { e.preventDefault(); runSearchSweep(); });
  runSame({ n: 500, kind: 'random' });
  runSweep();
  runSearchSweep();
}

async function runSame(spec) {
  const form = $('#same-form');
  try {
    await busy(form, $('#bar-time'), async () => {
      $('#bar-cmp').innerHTML = $('#bar-swap').innerHTML = '';
      const r = await api('/api/compare', spec);
      S.same = { ...r, label: spec.data ? 'your array' : S.meta.input_kinds[spec.kind].toLowerCase() };
      renderSame();
    });
  } catch (e) { $('#bar-time').innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}
function renderSame() {
  const r = S.same;
  if (!r || !isVisible('#view-compare')) return;
  const items = (f) => Object.entries(r.results).map(([k, v]) => ({ key: k, name: nameOf(k).replace(' sort', ''), color: colorOf(k), value: v[f] }))
    .sort((a, b) => a.value - b.value);
  barRows($('#bar-time'), items('time_us'), fmtTime);
  barRows($('#bar-cmp'), items('comparisons'), fmtInt);
  barRows($('#bar-swap'), items('swaps'), fmtInt);
  const fast = items('time_us')[0];
  const few = items('comparisons')[0];
  $('#same-summary').textContent = `${fmtInt(r.n)} numbers (${r.label}). Fastest: ${fast.name} sort at ${fmtTime(fast.value)}. Fewest comparisons: ${few.name} sort with ${fmtInt(few.value)}.`;
  $('#same-note').textContent = 'Merge sort moves values by copying them back from a buffer instead of swapping, so it reports zero swaps. The size benchmark below also shows array writes for a like-for-like view.';
}

async function runSweep() {
  const form = $('#sweep-form');
  const err = $('#sweep-error'); err.hidden = true;
  try {
    const sizes = parseSizes($('#sweep-sizes').value, S.meta.limits.bench_n);
    await busy(form, $('#sweep-chart'), async () => {
      S.sweep = await api('/api/benchmark', { mode: 'sort', sizes, kind: $('#sweep-kind').value });
      if (!S.sweep.metrics[UI.sweep.metric]) UI.sweep.metric = 'time_us';
      buildMetricSeg('#sweep-metric', S.sweep.metrics, UI.sweep.metric, (v) => { UI.sweep.metric = v; renderSweep(); });
      renderSweep();
    });
  } catch (e) { err.textContent = e.message; err.hidden = false; $('#sweep-chart').innerHTML = ''; }
}
function seriesFor(keys, results, metric) {
  return keys.filter((k) => results[k]).map((k) => ({
    key: k, name: nameOf(k), color: colorOf(k), shape: shapeOf(k), values: results[k].map((r) => r[metric]),
  }));
}
function renderSweep() {
  const d = S.sweep;
  if (!d || !isVisible('#view-compare')) return;
  const u = UI.sweep;
  const label = d.metrics[u.metric];
  chartView($('#sweep-chart'), u, { x: d.sizes, xLabel: 'Input size n', series: seriesFor(S.sorts, d.results, u.metric) }, {
    yLabel: label, fmt: u.metric === 'time_us' ? fmtTime : fmtNum,
    ariaLabel: `${label} against input size for each sorting algorithm`,
    onToggle: (k) => { u.hidden.has(k) ? u.hidden.delete(k) : u.hidden.add(k); renderSweep(); },
  });
}

async function runSearchSweep() {
  const form = $('#search-form');
  const err = $('#search-error'); err.hidden = true;
  try {
    const sizes = parseSizes($('#search-sizes').value, 50000);
    await busy(form, $('#search-chart'), async () => {
      S.search = await api('/api/benchmark', { mode: 'search', sizes });
      buildMetricSeg('#search-metric', S.search.metrics, UI.search.metric, (v) => { UI.search.metric = v; renderSearch(); });
      renderSearch();
    });
  } catch (e) { err.textContent = e.message; err.hidden = false; $('#search-chart').innerHTML = ''; }
}
function renderSearch() {
  const d = S.search;
  if (!d || !isVisible('#view-compare')) return;
  const u = UI.search;
  const label = d.metrics[u.metric];
  chartView($('#search-chart'), u, { x: d.sizes, xLabel: 'Array size n', series: seriesFor(S.searches, d.results, u.metric) }, {
    yLabel: label, fmt: u.metric === 'time_us' ? fmtTime : fmtNum,
    ariaLabel: `${label} against array size for linear and binary search`,
    onToggle: (k) => { u.hidden.has(k) ? u.hidden.delete(k) : u.hidden.add(k); renderSearch(); },
  });
}

// ------------------------------------------------------------- complexity
function initComplexity() {
  const rows = [...S.searches, ...S.sorts].map((k) => {
    const m = S.meta.algorithms[k];
    return `<tr data-algo="${k}" tabindex="0" aria-selected="${k === S.caseAlgo}">
      <th scope="row">${esc(m.name)}</th><td class="o">${esc(m.best)}</td><td class="o">${esc(m.average)}</td><td class="o">${esc(m.worst)}</td>
      <td class="o">${esc(m.space)}</td><td>${m.kind === 'sort' ? (m.stable ? 'Yes' : 'No') : '-'}</td><td>${m.in_place ? 'Yes' : 'No'}</td></tr>`;
  }).join('');
  $('#cx-table').innerHTML = `<thead><tr><th scope="col">Algorithm</th><th scope="col">Best</th><th scope="col">Average</th><th scope="col">Worst</th><th scope="col">Space</th><th scope="col">Stable</th><th scope="col">In place</th></tr></thead><tbody>${rows}</tbody>`;
  const pick = (tr) => { if (tr) selectCaseAlgo(tr.dataset.algo); };
  $('#cx-table').addEventListener('click', (e) => pick(e.target.closest('tr[data-algo]')));
  $('#cx-table').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e.target.closest('tr[data-algo]')); } });
  $('#case-form').addEventListener('submit', (e) => { e.preventDefault(); runCases(); });
  $('#case-sizes').addEventListener('input', () => { S.caseSizesTouched = true; });
  bindSeg('#case-scale', (v) => { UI.cases.scale = v; renderCases(); });
  bindSeg('#case-view', (v) => { UI.cases.view = v; renderCases(); });
  bindSeg('#growth-scale', (v) => { UI.growth.scale = v; renderGrowth(); });
  selectCaseAlgo(S.caseAlgo);
  renderGrowth();
}

const CASE_COLORS = { best: 0, average: 1, worst: 2 };
function selectCaseAlgo(key) {
  S.caseAlgo = key;
  const m = S.meta.algorithms[key];
  $$('#cx-table tbody tr').forEach((tr) => tr.setAttribute('aria-selected', String(tr.dataset.algo === key)));
  $('#case-title').textContent = `Best, average and worst case: ${m.name}`;
  if (!S.caseSizesTouched) $('#case-sizes').value = m.kind === 'search' ? '100, 250, 500, 1000, 1500, 2000' : '25, 50, 100, 200, 400, 800';
  const avgText = m.kind === 'search' ? 'A target picked at random from the array.' : 'Input in no particular order.';
  const card = (c, label, o, text) => `<div><h3><i style="background:${seriesColor(CASE_COLORS[c])}"></i>${label}</h3><span class="big">${esc(o)}</span><p>${esc(text)}</p></div>`;
  $('#case-notes').innerHTML = card('best', 'Best case', m.best, m.best_when)
    + card('average', 'Average case', m.average, avgText)
    + card('worst', 'Worst case', m.worst, m.worst_when)
    + `<div style="grid-column:1/-1"><h3>Space: ${esc(m.space)}</h3><p>${esc(m.space_note)}</p></div>`;
  const metrics = m.kind === 'search'
    ? { comparisons: 'Comparisons (average per search)', time_us: 'Time per search' }
    : { comparisons: 'Comparisons', swaps: 'Swaps', writes: 'Array writes', time_us: 'Execution time' };
  S.caseMetrics = metrics;
  if (!metrics[UI.cases.metric]) UI.cases.metric = 'comparisons';
  buildMetricSeg('#case-metric', metrics, UI.cases.metric, (v) => { UI.cases.metric = v; renderCases(); });
  runCases();
}

async function runCases() {
  const form = $('#case-form');
  const err = $('#case-error'); err.hidden = true;
  try {
    const sizes = parseSizes($('#case-sizes').value, S.meta.limits.case_n);
    await busy(form, $('#case-chart'), async () => {
      const key = S.caseAlgo;
      const r = await api('/api/cases', { algo: key, sizes });
      if (key !== S.caseAlgo) return;
      S.cases = r;
      renderCases();
    });
  } catch (e) { err.textContent = e.message; err.hidden = false; $('#case-chart').innerHTML = ''; }
}
function renderCases() {
  const d = S.cases;
  if (!d || !isVisible('#view-complexity') || d.algo !== S.caseAlgo) return;
  const u = UI.cases;
  const label = S.caseMetrics[u.metric];
  const series = Object.keys(d.cases).map((c) => ({
    key: c, name: d.labels[c], color: seriesColor(CASE_COLORS[c]), shape: SHAPES[CASE_COLORS[c]],
    values: d.cases[c].map((r) => r[u.metric]),
  }));
  chartView($('#case-chart'), u, { x: d.sizes, xLabel: 'Input size n', series }, {
    yLabel: label, fmt: u.metric === 'time_us' ? fmtTime : fmtNum,
    ariaLabel: `${label} for best, average and worst case of ${nameOf(d.algo)}`,
    onToggle: (k) => { u.hidden.has(k) ? u.hidden.delete(k) : u.hidden.add(k); renderCases(); },
  });
}

const GROWTH = { hidden: new Set() };
function renderGrowth() {
  if (!isVisible('#view-complexity')) return;
  const x = [2, 4, 8, 16, 32, 64, 128, 256];
  const defs = [['O(1)', () => 1], ['O(log n)', (n) => Math.log2(n)], ['O(n)', (n) => n],
    ['O(n log n)', (n) => n * Math.log2(n)], ['O(n²)', (n) => n * n]];
  const series = defs.map(([name, f], i) => ({ key: name, name, color: seriesColor(i), shape: SHAPES[i], values: x.map(f) }));
  lineChart($('#growth-chart'), {
    x, xLabel: 'Input size n', yLabel: 'Operations', series, log: UI.growth.scale === 'log', hidden: GROWTH.hidden,
    ariaLabel: 'Operation counts for common growth classes', fmt: fmtNum,
    onToggle: (k) => { GROWTH.hidden.has(k) ? GROWTH.hidden.delete(k) : GROWTH.hidden.add(k); renderGrowth(); },
  });
}

function redraw() {
  if (isVisible('#view-compare')) { renderSame(); renderSweep(); renderSearch(); }
  if (isVisible('#view-complexity')) { renderCases(); renderGrowth(); }
}

// ------------------------------------------------------------------- boot
(async function init() {
  try {
    S.meta = await api('/api/algorithms');
    S.sorts = S.meta.order.filter((k) => S.meta.algorithms[k].kind === 'sort');
    S.searches = S.meta.order.filter((k) => S.meta.algorithms[k].kind === 'search');
    fillKinds($('#gen-kind'));
    buildRail();
    const g = await api('/api/generate', { kind: 'random', n: 16 });
    setData(g.data);
    selectAlgo('quick');
  } catch (e) {
    showError(e.message);
    $('#narration').textContent = e.message;
  }
})();
