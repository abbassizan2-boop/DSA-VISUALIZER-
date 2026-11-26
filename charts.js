// Small dependency-free SVG/HTML chart helpers: line chart, bar rows, data table.

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const seriesColor = (i) => css(`--s${(i % 6) + 1}`);
export const SHAPES = ['circle', 'square', 'diamond', 'tri', 'tri-down', 'ring'];

export const fmtInt = (n) => Math.round(n).toLocaleString('en-US');
export function fmtNum(v) {
  if (Number.isInteger(v)) return v.toLocaleString('en-US');
  return v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(v >= 10 ? 1 : 2);
}
export function fmtTime(us) {
  if (us >= 1e6) return (us / 1e6).toFixed(2) + ' s';
  if (us >= 1e3) return (us / 1e3).toFixed(us >= 1e4 ? 1 : 2) + ' ms';
  return (us >= 100 ? us.toFixed(0) : us.toFixed(1)) + ' µs';
}
export function fmtCompact(v) {
  const a = Math.abs(v);
  if (a >= 1e9) return +(v / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return +(v / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return +(v / 1e3).toFixed(1) + 'k';
  if (a >= 1 || a === 0) return String(+v.toFixed(0));
  return String(+v.toFixed(2));
}

const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function shapeSVG(shape, cx, cy, r, color) {
  const st = `fill:${color};stroke:var(--surface);stroke-width:2`;
  switch (shape) {
    case 'square': return `<rect x="${cx - r}" y="${cy - r}" width="${2 * r}" height="${2 * r}" rx="1.5" style="${st}"/>`;
    case 'diamond': { const d = r * 1.35; return `<polygon points="${cx},${cy - d} ${cx + d},${cy} ${cx},${cy + d} ${cx - d},${cy}" style="${st}"/>`; }
    case 'tri': return `<polygon points="${cx},${cy - r * 1.3} ${cx + r * 1.25},${cy + r} ${cx - r * 1.25},${cy + r}" style="${st}"/>`;
    case 'tri-down': return `<polygon points="${cx},${cy + r * 1.3} ${cx + r * 1.25},${cy - r} ${cx - r * 1.25},${cy - r}" style="${st}"/>`;
    case 'ring': return `<circle cx="${cx}" cy="${cy}" r="${r}" style="fill:var(--surface);stroke:${color};stroke-width:2.5"/>`;
    default: return `<circle cx="${cx}" cy="${cy}" r="${r}" style="${st}"/>`;
  }
}

function niceNum(range, round) {
  const exp = Math.floor(Math.log10(range));
  const f = range / 10 ** exp;
  const nf = round ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10);
  return nf * 10 ** exp;
}
function niceTicks(lo, hi, count = 5) {
  if (hi === lo) hi = lo + 1;
  const step = niceNum(niceNum(hi - lo, false) / (count - 1), true);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}

/**
 * o: { x:number[], xLabel, yLabel, series:[{key,name,color,shape,values}], log, hidden:Set,
 *      onToggle(key), fmt(v), axisFmt(v), ariaLabel }
 */
export function lineChart(host, o) {
  const hidden = o.hidden || new Set();
  const vis = o.series.filter((s) => !hidden.has(s.key));
  const fmt = o.fmt || fmtNum;
  const axisFmt = o.axisFmt || fmtCompact;
  host.innerHTML = '';

  if (o.series.length > 1) {
    const lg = el('div', 'legend');
    o.series.forEach((s) => {
      const b = el('button', 'lg-item');
      b.type = 'button';
      b.setAttribute('aria-pressed', hidden.has(s.key) ? 'false' : 'true');
      b.title = hidden.has(s.key) ? `Show ${s.name}` : `Hide ${s.name}`;
      b.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${shapeSVG(s.shape, 8, 8, 4.5, s.color)}</svg><span>${esc(s.name)}</span>`;
      b.addEventListener('click', () => o.onToggle && o.onToggle(s.key));
      lg.append(b);
    });
    host.append(lg);
  }

  const wrap = el('div', 'chart-wrap');
  host.append(wrap);
  if (!vis.length) {
    wrap.innerHTML = '<p class="empty">Turn on at least one series in the legend to see the chart.</p>';
    return;
  }

  const W = Math.max(300, wrap.clientWidth || 600);
  const H = Math.round(Math.min(380, Math.max(250, W * 0.46)));
  const direct = vis.length >= 2 && vis.length <= 4;
  const m = { l: 60, r: direct ? 104 : 20, t: 14, b: 46 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const xs = o.x;
  const xmin = Math.min(...xs);
  const xmax = Math.max(...xs);
  const X = (v) => (xmax === xmin ? m.l + pw / 2 : m.l + ((v - xmin) / (xmax - xmin)) * pw);

  const vals = vis.flatMap((s) => s.values).filter((v) => v != null);
  let yticks;
  let Y;
  let note = '';
  if (o.log) {
    const pos = vals.filter((v) => v > 0);
    const lo = Math.floor(Math.log10(pos.length ? Math.min(...pos) : 1));
    let hi = Math.ceil(Math.log10(Math.max(...vals, 1)));
    if (hi <= lo) hi = lo + 1;
    yticks = [];
    for (let e = lo; e <= hi; e++) yticks.push(10 ** e);
    Y = (v) => m.t + ph - ((Math.log10(Math.max(v, 10 ** lo)) - lo) / (hi - lo)) * ph;
    if (vals.some((v) => v <= 0)) note = 'Zero values sit on the bottom line in log scale.';
  } else {
    yticks = niceTicks(0, Math.max(...vals, 0) || 1, 5);
    const top = yticks[yticks.length - 1];
    Y = (v) => m.t + ph - (v / top) * ph;
  }
  let xt = xs.length <= 7 ? [...xs].sort((a, b) => a - b) : niceTicks(xmin, xmax, 6).filter((v) => v >= xmin && v <= xmax);
  // drop labels that would collide with the previous one
  const kept = [];
  xt.forEach((v) => { if (!kept.length || X(v) - X(kept[kept.length - 1]) >= 40) kept.push(v); });
  xt = kept;

  let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(o.ariaLabel || 'Line chart')}">`;
  svg += '<g class="ax">';
  yticks.forEach((t) => {
    const y = Y(t);
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" class="grid"/>`;
    svg += `<text x="${m.l - 8}" y="${y + 4}" text-anchor="end">${esc(axisFmt(t))}</text>`;
  });
  svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${m.t + ph}" y2="${m.t + ph}" class="base"/>`;
  xt.forEach((t) => {
    svg += `<line x1="${X(t)}" x2="${X(t)}" y1="${m.t + ph}" y2="${m.t + ph + 4}" class="base"/>`;
    svg += `<text x="${X(t)}" y="${m.t + ph + 18}" text-anchor="middle">${esc(fmtCompact(t))}</text>`;
  });
  svg += `<text x="${m.l + pw / 2}" y="${H - 6}" text-anchor="middle" class="title">${esc(o.xLabel || '')}</text>`;
  svg += `<text transform="translate(14 ${m.t + ph / 2}) rotate(-90)" text-anchor="middle" class="title">${esc(o.yLabel || '')}</text>`;
  svg += '</g>';

  const showMarkers = xs.length <= 12;
  vis.forEach((s) => {
    const pts = s.values.map((v, i) => (v == null ? null : [X(xs[i]), Y(v)])).filter(Boolean);
    svg += `<path d="${pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')}" fill="none" style="stroke:${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (showMarkers) pts.forEach((p) => { svg += shapeSVG(s.shape, p[0], p[1], 4, s.color); });
  });

  if (direct) {
    const labels = vis.map((s) => ({ name: s.name, y: Y(s.values[s.values.length - 1]) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 15) labels[i].y = labels[i - 1].y + 15;
    labels.forEach((l) => { svg += `<text x="${W - m.r + 10}" y="${l.y + 4}" class="direct">${esc(l.name)}</text>`; });
  }
  svg += `<line class="xh" y1="${m.t}" y2="${m.t + ph}" style="display:none"/><g class="hov"></g>`;
  svg += `<rect class="hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/></svg>`;
  wrap.insertAdjacentHTML('beforeend', svg);
  if (note) wrap.insertAdjacentHTML('beforeend', `<p class="chart-note">${esc(note)}</p>`);

  const svgEl = wrap.querySelector('svg');
  const hit = svgEl.querySelector('.hit');
  const xh = svgEl.querySelector('.xh');
  const hov = svgEl.querySelector('.hov');
  const tip = el('div', 'tooltip');
  tip.hidden = true;
  wrap.append(tip);

  const show = (ev) => {
    const r = svgEl.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    let best = 0;
    xs.forEach((v, i) => { if (Math.abs(X(v) - px) < Math.abs(X(xs[best]) - px)) best = i; });
    const x = X(xs[best]);
    xh.setAttribute('x1', x); xh.setAttribute('x2', x); xh.style.display = '';
    hov.innerHTML = vis.map((s) => (s.values[best] == null ? '' : shapeSVG(s.shape, x, Y(s.values[best]), 5.5, s.color))).join('');
    const rows = vis.filter((s) => s.values[best] != null).sort((a, b) => b.values[best] - a.values[best]);
    tip.innerHTML = `<div class="tt-title">${esc(o.xLabel || 'x')}: ${esc(fmtInt(xs[best]))}</div>` + rows.map((s) =>
      `<div class="tt-row"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">${shapeSVG(s.shape, 7, 7, 4, s.color)}</svg><span class="tt-name">${esc(s.name)}</span><span class="tt-val">${esc(fmt(s.values[best]))}</span></div>`).join('');
    tip.hidden = false;
    const scale = r.width / W;
    const tw = tip.offsetWidth;
    let left = x * scale + 14;
    if (left + tw > r.width) left = x * scale - tw - 14;
    tip.style.left = Math.max(4, left) + 'px';
    tip.style.top = Math.max(0, m.t * scale) + 'px';
  };
  const hide = () => { tip.hidden = true; xh.style.display = 'none'; hov.innerHTML = ''; };
  hit.addEventListener('pointermove', show);
  hit.addEventListener('pointerdown', show);
  hit.addEventListener('pointerleave', hide);
}

/** Table view of the same data (accessible alternative to the chart). */
export function dataTable(host, o) {
  const fmt = o.fmt || fmtNum;
  const head = `<tr><th scope="col">${esc(o.xLabel)}</th>${o.series.map((s) => `<th scope="col">${esc(s.name)}</th>`).join('')}</tr>`;
  const body = o.x.map((x, i) => `<tr><th scope="row">${esc(fmtInt(x))}</th>${o.series.map((s) => `<td>${s.values[i] == null ? '' : esc(fmt(s.values[i]))}</td>`).join('')}</tr>`).join('');
  host.innerHTML = `<div class="table-wrap"><table class="data"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

/** Horizontal bar rows: items [{key,name,color,value}] */
export function barRows(host, items, fmt = fmtNum) {
  const max = Math.max(...items.map((i) => i.value), 0);
  host.innerHTML = items.map((it) => {
    const w = max > 0 ? Math.max(it.value > 0 ? 1.5 : 0, (it.value / max) * 100) : 0;
    return `<div class="hbar" title="${esc(it.name)}: ${esc(fmt(it.value))}">
      <span class="hb-name">${esc(it.name)}</span>
      <span class="hb-track"><i style="width:${w}%;background:${it.color}"></i></span>
      <span class="hb-val">${esc(fmt(it.value))}</span></div>`;
  }).join('');
}
