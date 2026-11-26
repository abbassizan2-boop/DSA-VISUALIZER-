// The animated stage: replays recorded steps from the Python backend.
// Elements keep an identity (id) so a swap makes two bars slide past each other.

const SNAP = 200;
export const SPEEDS = [900, 600, 420, 280, 180, 110, 60, 30, 12, 4]; // ms per step, speed 1..10

const fmtVal = (v) => (Number.isInteger(v) ? String(v) : String(+v.toFixed(2)));

function clone(st) {
  return {
    arr: st.arr.map((o) => ({ id: o.id, v: o.v })),
    sorted: new Set(st.sorted),
    win: st.win && { ...st.win },
    region: st.region && { ...st.region },
    pivot: st.pivot && { ...st.pivot },
    aux: st.aux && { lo: st.aux.lo, vals: st.aux.vals.slice(), used: new Set(st.aux.used) },
    checked: new Set(st.checked),
    found: st.found,
    notfound: st.notfound,
  };
}

function apply(st, s) {
  switch (s.op) {
    case 'cmp': if (s.j == null && s.r === false) st.checked.add(s.i); break;
    case 'swap': { const t = st.arr[s.i]; st.arr[s.i] = st.arr[s.j]; st.arr[s.j] = t; break; }
    case 'set':
      st.arr[s.i].v = s.v;
      if (s.s != null && st.aux) st.aux.used.add(s.s - st.aux.lo);
      break;
    case 'aux': st.aux = { lo: s.lo, vals: s.vals.slice(), used: new Set() }; break;
    case 'auxclear': st.aux = null; break;
    case 'pivot': st.pivot = s.i == null ? null : { i: s.i, label: s.label }; break;
    case 'window': st.win = { lo: s.lo, hi: s.hi, mid: s.mid }; break;
    case 'region': st.region = { lo: s.lo, hi: s.hi }; break;
    case 'sorted':
      s.idx.forEach((i) => st.sorted.add(i));
      if (st.sorted.size === st.arr.length) { st.win = null; st.pivot = null; st.aux = null; st.region = null; }
      break;
    case 'found': st.found = s.i; break;
    case 'notfound': st.notfound = true; break;
    default: break;
  }
}

export class Stage {
  constructor(root, hooks = {}) {
    this.root = root;
    this.hooks = hooks;
    root.innerHTML = `
      <div class="plot"><div class="region"></div></div>
      <div class="idxrow"></div>
      <div class="ptrrow"></div>
      <div class="auxwrap" hidden><div class="auxcap">Temporary buffer</div><div class="auxplot"></div></div>`;
    this.plot = root.querySelector('.plot');
    this.regionEl = root.querySelector('.region');
    this.idxRow = root.querySelector('.idxrow');
    this.ptrRow = root.querySelector('.ptrrow');
    this.auxWrap = root.querySelector('.auxwrap');
    this.auxPlot = root.querySelector('.auxplot');
    this.bars = [];
    this.chips = [];
    this.abars = [];
    this.steps = [];
    this.n = 0;
    this.k = 0;
    this.speed = 5;
    this.playing = false;
    this.msg = '';
    this.setSpeed(5);
    new ResizeObserver(() => { if (this.n) { this.layout(); this.render(); } }).observe(root);
  }

  setSpeed(s) {
    this.speed = s;
    const iv = SPEEDS[s - 1];
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.root.style.setProperty('--dur', reduce || iv < 60 ? '0ms' : Math.min(iv * 0.85, 260) + 'ms');
  }

  initState() {
    return {
      arr: this.run.start.map((v, i) => ({ id: i, v })),
      sorted: new Set(), win: null, region: null, pivot: null, aux: null,
      checked: new Set(), found: null, notfound: false,
    };
  }

  load(run) {
    this.pause();
    this.run = run;
    this.steps = run.steps;
    this.n = run.start.length;
    this.vmin = Math.min(...run.start);
    this.vmax = Math.max(...run.start);
    this.plot.querySelectorAll('.bar').forEach((b) => b.remove());
    this.bars = run.start.map(() => {
      const b = document.createElement('div');
      b.className = 'bar';
      b.innerHTML = '<span class="val"></span>';
      this.plot.append(b);
      return b;
    });
    this.auxWrap.hidden = run.algo !== 'merge';
    this.chips.forEach((c) => c.remove());
    this.chips = [];
    this.abars.forEach((b) => b.remove());
    this.abars = [];

    const T = this.steps.length;
    this.cumC = new Int32Array(T + 1);
    this.cumS = new Int32Array(T + 1);
    this.cumW = new Int32Array(T + 1);
    for (let i = 0; i < T; i++) {
      const s = this.steps[i];
      this.cumC[i + 1] = this.cumC[i] + (s.op === 'cmp' || s.op === 'auxcmp' ? 1 : 0);
      this.cumS[i + 1] = this.cumS[i] + (s.op === 'swap' ? 1 : 0);
      this.cumW[i + 1] = this.cumW[i] + (s.op === 'swap' ? 2 : s.op === 'set' ? 1 : 0);
    }
    this.snaps = [];
    const st = this.initState();
    for (let i = 0; i < T; i++) {
      if (i % SNAP === 0) this.snaps[i / SNAP] = clone(st);
      apply(st, this.steps[i]);
    }
    this.k = 0;
    this.state = this.initState();
    this.msg = '';
    this.layout();
    this.render();
    this.emit();
  }

  // ---- geometry ---------------------------------------------------------
  layout() {
    const W = this.plot.clientWidth || 600;
    this.W = W;
    this.H = Math.round(Math.min(340, Math.max(210, W * 0.4)));
    this.slot = W / this.n;
    this.barW = Math.max(2, Math.round(this.slot * 0.8 * 10) / 10);
    this.plot.style.height = this.H + 'px';
    this.auxH = Math.round(this.H * 0.42);
    this.auxPlot.style.height = this.auxH + 'px';
    this.showVals = this.n <= 40;
    this.root.classList.toggle('show-vals', this.showVals);
    this.root.style.setProperty('--valsize', (this.slot < 26 ? 10 : 12) + 'px');
    if (this.showVals) {
      this.idxRow.style.display = '';
      this.idxRow.innerHTML = Array.from({ length: this.n }, (_, i) =>
        `<span style="left:${i * this.slot}px;width:${this.slot}px">${i}</span>`).join('');
    } else {
      this.idxRow.style.display = 'none';
      this.idxRow.innerHTML = '';
    }
  }

  height(v, maxH) {
    const pct = this.vmax === this.vmin ? 0.6 : 0.12 + 0.88 * ((v - this.vmin) / (this.vmax - this.vmin));
    return Math.round(pct * maxH * 10) / 10;
  }

  // ---- drawing ----------------------------------------------------------
  render() {
    if (!this.state) return;
    const st = this.state;
    const n = this.n;
    const slot = this.slot;
    const cur = this.k > 0 ? this.steps[this.k - 1] : null;
    const allSorted = st.sorted.size === n;
    const cmp = new Set(); const swp = new Set(); const hit = new Set();
    if (cur) {
      if (cur.op === 'cmp') {
        if (cur.j == null && (cur.r === true || cur.r === 0)) hit.add(cur.i);
        else { cmp.add(cur.i); if (cur.j != null) cmp.add(cur.j); }
      } else if (cur.op === 'swap') { swp.add(cur.i); swp.add(cur.j); }
      else if (cur.op === 'set') swp.add(cur.i);
    }
    const plotMax = this.H - 24;
    st.arr.forEach((item, idx) => {
      const b = this.bars[item.id];
      let c = 'bar';
      if ((st.win && !allSorted && (idx < st.win.lo || idx > st.win.hi)) || st.checked.has(idx)) c += ' dim';
      if (st.sorted.has(idx)) c += ' sorted';
      if (st.pivot && st.pivot.i === idx) c += ' pivot';
      if (st.win && st.win.mid === idx && !allSorted) c += ' mid';
      if (st.found === idx) c += ' found';
      if (hit.has(idx)) c += ' hit';
      if (cmp.has(idx)) c += ' cmp';
      if (swp.has(idx)) c += ' swap';
      if (b._c !== c) { b.className = c; b._c = c; }
      b.style.width = this.barW + 'px';
      b.style.height = this.height(item.v, plotMax) + 'px';
      b.style.transform = `translateX(${(idx * slot + (slot - this.barW) / 2).toFixed(2)}px)`;
      if (this.showVals) { const t = fmtVal(item.v); if (b._t !== t) { b.firstChild.textContent = t; b._t = t; } }
    });

    // sorted-so-far region (insertion sort)
    if (st.region && !allSorted) {
      this.regionEl.style.display = 'block';
      this.regionEl.style.left = st.region.lo * slot + 'px';
      this.regionEl.style.width = (st.region.hi - st.region.lo + 1) * slot + 'px';
    } else this.regionEl.style.display = 'none';

    // pointer chips (lo / mid / hi, pivot, min)
    const groups = new Map();
    const add = (i, t) => groups.set(i, (groups.get(i) ? groups.get(i) + ' · ' : '') + t);
    if (st.win && st.win.mid != null && !allSorted) { add(st.win.lo, 'lo'); add(st.win.mid, 'mid'); add(st.win.hi, 'hi'); }
    if (st.pivot) add(st.pivot.i, st.pivot.label);
    const list = [...groups.entries()];
    while (this.chips.length < list.length) {
      const c = document.createElement('span');
      c.className = 'chip';
      this.ptrRow.append(c);
      this.chips.push(c);
    }
    this.chips.forEach((c, i) => {
      if (i < list.length) {
        c.style.display = '';
        c.style.left = (list[i][0] * slot + slot / 2).toFixed(1) + 'px';
        c.textContent = list[i][1];
      } else c.style.display = 'none';
    });

    // merge buffer
    if (this.run.algo === 'merge') {
      const aux = st.aux;
      const vals = aux ? aux.vals : [];
      while (this.abars.length < vals.length) {
        const b = document.createElement('div');
        this.auxPlot.append(b);
        this.abars.push(b);
      }
      this.abars.forEach((b, i) => {
        if (i >= vals.length) { b.style.display = 'none'; return; }
        let c = 'abar';
        if (aux.used.has(i)) c += ' used';
        if (cur && cur.op === 'auxcmp' && (cur.i - aux.lo === i || cur.j - aux.lo === i)) c += ' cmp';
        b.style.display = '';
        b.className = c;
        b.style.width = this.barW + 'px';
        b.style.height = this.height(vals[i], this.auxH - 4) + 'px';
        b.style.left = ((aux.lo + i) * slot + (slot - this.barW) / 2).toFixed(2) + 'px';
      });
    }
  }

  emit() {
    const k = this.k;
    const T = this.steps.length;
    const cur = k > 0 ? this.steps[k - 1] : null;
    this.hooks.onChange && this.hooks.onChange({
      k, total: T, step: cur, msg: this.msg, line: cur ? cur.l : null,
      comparisons: this.cumC[k], swaps: this.cumS[k], writes: this.cumW[k],
      atEnd: k === T, state: this.state,
    });
  }

  // ---- playback ---------------------------------------------------------
  _advance() {
    const T = this.steps.length;
    if (this.k >= T) return false;
    let k = this.k;
    do { apply(this.state, this.steps[k]); k++; } while (k < T && this.steps[k - 1].quiet);
    this.k = k;
    this._updateMsg();
    return true;
  }

  _updateMsg() {
    this.msg = '';
    for (let i = this.k - 1; i >= 0; i--) if (this.steps[i].m) { this.msg = this.steps[i].m; break; }
  }

  _commit() { this.render(); this.emit(); }

  next() { this.pause(); const ok = this._advance(); if (ok) this._commit(); return ok; }

  prev() {
    this.pause();
    let k = this.k - 1;
    while (k > 0 && this.steps[k - 1].quiet) k--;
    this.seek(Math.max(0, k));
  }

  seek(k) {
    const T = this.steps.length;
    k = Math.max(0, Math.min(T, k | 0));
    let m = Math.floor(k / SNAP);
    while (m > 0 && !this.snaps[m]) m--;
    const st = clone(this.snaps[m] || this.initState());
    for (let i = m * SNAP; i < k; i++) apply(st, this.steps[i]);
    this.state = st;
    this.k = k;
    this._updateMsg();
    this._commit();
  }

  reset() { this.pause(); this.seek(0); }
  end() { this.pause(); this.seek(this.steps.length); }

  play() {
    if (this.playing || !this.steps.length) return;
    if (this.k >= this.steps.length) this.seek(0);
    this.playing = true;
    this.hooks.onPlayState && this.hooks.onPlayState(true);
    let last = performance.now();
    let acc = 0;
    const loop = (now) => {
      if (!this.playing) return;
      acc += Math.min(100, now - last);
      last = now;
      const iv = SPEEDS[this.speed - 1];
      let guard = 80;
      let ended = false;
      while (acc >= iv && guard-- > 0) {
        acc -= iv;
        if (!this._advance()) { ended = true; break; }
      }
      this._commit();
      if (ended || this.k >= this.steps.length) { this.pause(); return; }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  pause() {
    const was = this.playing;
    this.playing = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (was) this.hooks.onPlayState && this.hooks.onPlayState(false);
  }

  toggle() { this.playing ? this.pause() : this.play(); }
}
