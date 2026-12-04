// Loop (Monitor) — per-instrument indicator state on candles + the reflexive loop (Narrative ↔ Price → Verdict).
// Contract: mount(root, ctx) / unmount(). Data: ctx.data('state'), ctx.data('candles/<SYM>_<TF>'), ledger via ctx.data('ledger.seed') + localStorage.
// No account / position / balance data is read or shown.
import { LS_KEY as LEDGER_KEY, normEntry, seedList, instMatch } from './ledger.js';

const SYMS = ['XAUUSD', 'EURUSD', 'USDX', 'NAS100'];
const TFS = ['1h', '4h', '1D'];
const TF_ALIASES = { '1h': ['1h', 'H1'], '4h': ['4h', 'H4'], '1D': ['1D', 'D1'] }; // SCHEMA: candles/<SYM>_<1h|4h|1D>.json
const NARR_KEY = 'loop.narrative.v1'; // ctx.store keys (localStorage 'psf:…')
const SEL_KEY = 'loop.sel.v1';
const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

let S = null; // module state

// ───────────────────────── utils ─────────────────────────
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
const pick = (o, keys) => { for (const k of keys) if (o && o[k] != null && o[k] !== '') return o[k]; return null; };
function lsGet(k, d) { try { const v = S.ctx.store.get(k, null); return v == null ? d : v; } catch (e) { return d; } }
function lsSet(k, v) { try { S.ctx.store.set(k, v); } catch (e) {} }
function decimals(sym, p) { if (sym === 'EURUSD') return 5; if (sym === 'USDX') return 3; const a = Math.abs(p || 0); return a < 10 ? 5 : a < 1000 ? 3 : 2; }
const fmtP = (p, sym) => p == null ? '—' : (+p).toFixed(decimals(sym, p));
const pct = (a, b) => (b - a) / a * 100;
const fmtPct = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%';
function toMs(t) {
  if (t == null) return null;
  if (typeof t === 'number') return t < 1e11 ? t * 1000 : t;
  const s = String(t).trim().replace(/\s*\([^)]*\)\s*$/, '');
  if (/^\d+$/.test(s)) return toMs(+s);
  const iso = s.includes('T') ? s : s.replace(' ', 'T');
  const d = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + (iso.length <= 10 ? 'T00:00:00Z' : 'Z'));
  return isNaN(d) ? null : d;
}
function fmtT(ms, tf, withYear) {
  if (ms == null) return '—';
  const d = new Date(ms);
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  const y = withYear ? ` ${d.getUTCFullYear()}` : '';
  if (tf === '1D') return day + y;
  return `${day}${y} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
function cssVar(names, fb) {
  const cs = getComputedStyle(S && S.root || document.documentElement);
  for (const n of names) {
    if (!cs.getPropertyValue(n).trim()) continue;
    if (n.startsWith('--font')) return cs.getPropertyValue(n).trim();
    try { if (S && S.ctx.color) { const c = S.ctx.color(n); if (c) return c; } } catch (e) {}
    return cs.getPropertyValue(n).trim();
  }
  return fb;
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ───────────────────────── data normalisation ─────────────────────────
function normBars(j) {
  let arr = Array.isArray(j) ? j : (j && (j.bars || j.candles || j.data || j.ohlc)) || [];
  // columnar {t:[],o:[],...}
  if (!Array.isArray(arr) && arr && Array.isArray(arr.t)) arr = arr.t.map((t, i) => [t, arr.o[i], arr.h[i], arr.l[i], arr.c[i]]);
  if (j && !Array.isArray(j) && Array.isArray(j.t) && Array.isArray(j.c)) arr = j.t.map((t, i) => [t, j.o[i], j.h[i], j.l[i], j.c[i]]);
  const out = [];
  for (const b of arr) {
    let t, o, h, l, c;
    if (Array.isArray(b)) [t, o, h, l, c] = b;
    else { t = pick(b, ['t', 'time', 'ts', 'timestamp', 'date']); o = pick(b, ['o', 'open']); h = pick(b, ['h', 'high']); l = pick(b, ['l', 'low']); c = pick(b, ['c', 'close']); }
    t = toMs(t); o = +o; h = +h; l = +l; c = +c;
    if (t == null || [o, h, l, c].some(isNaN)) continue;
    out.push({ t, o, h, l, c });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}
function rawEvents(j) {
  if (!j || Array.isArray(j)) return [];
  return j.events || j.markers || [];
}
// Find the state record for sym/tf in whatever shape state.json has.
function findState(st, sym, tf) {
  if (!st) return null;
  const tfOk = x => TF_ALIASES[tf].map(a => a.toLowerCase()).includes(String(x || '').toLowerCase());
  const scan = arr => arr.find(r => r && String(pick(r, ['sym', 'symbol', 'instrument']) || '').toUpperCase() === sym && tfOk(pick(r, ['tf', 'timeframe'])));
  if (Array.isArray(st)) return scan(st);
  for (const k of ['rows', 'states', 'items', 'state', 'latest']) if (Array.isArray(st[k])) { const r = scan(st[k]); if (r) return r; }
  const bySym = st.symbols || st.instruments || st.by_symbol || st;
  const s = bySym[sym] || bySym[sym.toLowerCase()];
  if (s) {
    if (Array.isArray(s)) return s.find(r => tfOk(pick(r, ['tf', 'timeframe'])));
    const byTf = s.tfs || s.timeframes || s.by_tf || s;
    for (const a of TF_ALIASES[tf]) if (byTf[a]) return byTf[a];
  }
  return null;
}
const dig = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function pickPath(o, paths) { for (const p of paths) { const v = dig(o, p); if (v != null && v !== '') return v; } return null; }
function normState(r) {
  if (!r) return null;
  const g = (...k) => num(pickPath(r, k));
  const biasRaw = pick(r, ['bias', 'hTr', 'bias_dir', 'trend']);
  let bias = 0;
  if (typeof biasRaw === 'string') bias = /long|bull|up|\+/i.test(biasRaw) ? 1 : /short|bear|down|-/i.test(biasRaw) ? -1 : 0;
  else if (biasRaw != null) bias = Math.sign(+biasRaw);
  const lockRaw = pickPath(r, ['lock', 'bias_lock', 'hLock', 'locked']);
  const prot = g('protected', 'hProt', 'prot'), ext = g('target', 'hExt', 'ext');
  let q1 = g('range.q1', 'q1'), mid = g('range.mid', 'mid'), q3 = g('range.q3', 'q3');
  if (prot != null && ext != null) {
    const lo = Math.min(prot, ext), hi = Math.max(prot, ext), R = hi - lo;
    if (q1 == null) q1 = lo + R * 0.25; if (mid == null) mid = lo + R * 0.5; if (q3 == null) q3 = lo + R * 0.75;
  }
  return {
    bias, biasTf: pick(r, ['bias_tf', 'htf']),
    lock: lockRaw === true || lockRaw === 1 || lockRaw === '1' || lockRaw === 'true',
    stale: [true, 1, '1', 'true'].includes(pickPath(r, ['stale', 'bias_stale'])),
    prot, ext, q1, mid, q3,
    pos: g('pos'), close: g('close'),
    inZone: [true, 1, '1', 'true'].includes(pickPath(r, ['zone.in_zone', 'inZone', 'in_zone'])),
    zoneSide: pickPath(r, ['zone.side', 'zone_side', 'zoneSide']) || '',
    stars: g('zone.stars', 'stars') || 0,
    chartTrend: g('chart.trend', 'chart_trend', 'cTr'),
    gL4: g('gann73.L4', 'gL4', 'L4'), gM: g('gann73.MID', 'gM', 'MID'), gU4: g('gann73.U4', 'gU4', 'U4'),
    protT: toMs(pick(r, ['hProtT', 'protT', 'prot_t'])), extT: toMs(pick(r, ['hExtT', 'extT', 'ext_t'])),
    barT: toMs(pick(r, ['bar_utc', 'bar_t', 'time'])),
    loggedT: pick(r, ['logged_utc', 'generated', 'asof']),
    ageH: g('data_age_h'),
    lastChartEv: pickPath(r, ['chart.last_event', 'last_chart_event_utc', 'last_chart_event']),
    lastBiasEv: pickPath(r, ['last_bias_event', 'last_bias_event_utc']),
    events: r.events || r.markers || [],
  };
}
function parseEvString(s, scope) {
  // "2026-11-19 15:00 (-1)" → ±1 BOS, ±2 MSB
  if (!s || typeof s !== 'string') return null;
  const m = s.match(/^(.*?)\s*\(([+-]?\d)\)\s*$/);
  if (!m) return null;
  const code = +m[2];
  return { t: toMs(m[1]), dir: Math.sign(code), kind: Math.abs(code) === 2 ? 'MSB' : 'BOS', scope };
}
const evOf = (x, scope) => (typeof x === 'string' ? parseEvString(x, scope) : normEvent(x, scope));
function normEvent(e, scope) {
  if (typeof e === 'string') return parseEvString(e, scope);
  if (!e) return null;
  let kind = String(pick(e, ['kind', 'type', 'ev', 'event', 'name']) || '').toUpperCase();
  let dir = pick(e, ['dir', 'direction', 'side']);
  const code = num(pick(e, ['code', 'ev_code']));
  if (code != null && !kind) { kind = Math.abs(code) === 2 ? 'MSB' : 'BOS'; dir = Math.sign(code); }
  if (/^[+-]?\d$/.test(kind)) { const c = +kind; kind = Math.abs(c) === 2 ? 'MSB' : 'BOS'; dir = Math.sign(c); }
  if (!/BOS|MSB|CHOCH/.test(kind)) return null;
  if (typeof dir === 'string') dir = /up|bull|long|\+|1/i.test(dir) ? 1 : -1;
  return { t: toMs(pick(e, ['t', 'time', 'ts', 'utc', 'bar_utc'])), dir: Math.sign(+dir || 0) || 1, kind: kind.includes('MSB') ? 'MSB' : kind.includes('CHOCH') ? 'MSB' : 'BOS', price: num(pick(e, ['price', 'level', 'p'])), scope: e.scope || scope };
}

async function loadCandles(sym, tf) {
  const key = sym + '_' + tf;
  if (S.cache[key]) return S.cache[key];
  let lastErr;
  for (const a of TF_ALIASES[tf]) {
    try {
      const j = await S.ctx.data(`candles/${sym}_${a}`);
      const bars = normBars(j);
      if (bars.length) { const r = { bars, events: rawEvents(j) }; S.cache[key] = r; return r; }
    } catch (e) { lastErr = e; }
  }
  S.cache[key] = { bars: [], events: [], err: lastErr };
  return S.cache[key];
}

function ledgerEntries() {
  const local = lsGet(LEDGER_KEY, { overrides: {}, removed: [] });
  const rm = new Set(local.removed || []);
  const out = new Map();
  const fix = (o, id) => (o && Array.isArray(o.instruments) && Array.isArray(o.tfs) ? { ...o, id } : { ...normEntry(o || {}, 0), id });
  for (const e of S.ledgerSeed) if (!rm.has(e.id)) out.set(e.id, local.overrides && local.overrides[e.id] ? { ...e, ...fix(local.overrides[e.id], e.id) } : e);
  for (const [id, e] of Object.entries(local.overrides || {})) if (!out.has(id) && !rm.has(id)) out.set(id, fix(e, id));
  return [...out.values()];
}

// ───────────────────────── chart ─────────────────────────
class CandleChart {
  constructor(host, onCursor) {
    this.host = host; this.onCursor = onCursor;
    this.cv = document.createElement('canvas');
    this.cv.className = 'lp-canvas';
    this.cv.setAttribute('role', 'img');
    host.appendChild(this.cv);
    this.ctx = this.cv.getContext('2d');
    this.bars = []; this.st = null; this.events = []; this.anchor = null; this.ref = null; this.sym = ''; this.tf = '';
    this.count = 120; this.end = 0; // end = index of rightmost bar (float), count = visible bars
    this.cursor = null; this.ptrs = new Map(); this.raf = 0;
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
    this._bind();
  }
  setData({ bars, st, events, sym, tf, anchor, ref }) {
    const fresh = sym !== this.sym || tf !== this.tf || bars.length !== this.bars.length;
    Object.assign(this, { bars, st, events, sym, tf, anchor, ref });
    if (fresh) this.reset(false);
    this.cv.setAttribute('aria-label', `${sym} ${tf} mum grafiği, ${bars.length} bar` + (st ? `, bias ${st.bias > 0 ? 'LONG' : st.bias < 0 ? 'SHORT' : 'yok'}` : ''));
    this.draw();
  }
  reset(redraw = true) {
    const w = this.w || 800;
    this.count = Math.max(30, Math.min(this.bars.length, Math.round(w / 7)));
    this.end = this.bars.length - 1 + Math.max(4, this.count * 0.08);
    this.cursor = null;
    if (redraw) this.draw();
  }
  zoom(f, cx) {
    const n = this.bars.length; if (!n) return;
    const pw = this.plotW();
    const at = cx == null ? 1 : Math.max(0, Math.min(1, (cx - this.pad.l) / pw));
    const idxAt = this.end - this.count * (1 - at);
    this.count = Math.max(15, Math.min(Math.max(n * 1.1, 30), this.count * f));
    this.end = idxAt + this.count * (1 - at);
    this.clamp(); this.draw();
  }
  pan(dxPx) { const bw = this.plotW() / this.count; this.end -= dxPx / bw; this.clamp(); this.draw(); }
  clamp() { const n = this.bars.length; this.end = Math.max(this.count * 0.3, Math.min(n - 1 + this.count * 0.6, this.end)); }
  plotW() { return Math.max(10, this.w - this.pad.l - this.pad.r); }
  _bind() {
    const cv = this.cv;
    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture(e.pointerId);
      this.ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY, x0: e.offsetX, t0: performance.now() });
      if (this.ptrs.size >= 2) { for (const q of this.ptrs.values()) q.moved = true; const [a, b] = [...this.ptrs.values()]; this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), count: this.count }; }
    });
    cv.addEventListener('pointermove', e => {
      const p = this.ptrs.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse') this.setCursor(e.offsetX, e.offsetY); return; }
      if (this.ptrs.size === 2 && this.pinch) {
        p.x = e.offsetX; p.y = e.offsetY;
        const [a, b] = [...this.ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 10) { const target = this.pinch.count * this.pinch.d / d; this.zoom(target / this.count, (a.x + b.x) / 2); }
        return;
      }
      const dx = e.offsetX - p.x; p.x = e.offsetX; p.y = e.offsetY;
      if (Math.abs(e.offsetX - p.x0) > 4) { p.moved = true; this.pan(dx); }
      if (e.pointerType !== 'mouse' && !p.moved) this.setCursor(e.offsetX, e.offsetY);
    });
    const up = e => {
      const p = this.ptrs.get(e.pointerId);
      this.ptrs.delete(e.pointerId);
      if (this.ptrs.size < 2) this.pinch = null;
      if (this.ptrs.size === 1) { const rest = [...this.ptrs.values()][0]; rest.moved = true; } // finishing a pinch never pans/taps
      if (p && !p.moved && performance.now() - p.t0 < 400) {
        const now = performance.now();
        if (this.lastTap && now - this.lastTap < 300) { this.reset(); this.lastTap = 0; return; }
        this.lastTap = now; this.setCursor(e.offsetX, e.offsetY, true);
      }
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !this.sticky) { this.cursor = null; this.draw(); this.onCursor && this.onCursor(null); } });
    cv.addEventListener('wheel', e => { e.preventDefault(); if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.pan(-e.deltaX); else this.zoom(Math.exp(e.deltaY * 0.0015), e.offsetX); }, { passive: false });
    cv.tabIndex = 0;
    cv.addEventListener('keydown', e => {
      const k = e.key;
      if (k === 'ArrowLeft') this.pan(40); else if (k === 'ArrowRight') this.pan(-40);
      else if (k === '+' || k === '=') this.zoom(0.8); else if (k === '-') this.zoom(1.25);
      else if (k === '0' || k === 'Home') this.reset(); else return;
      e.preventDefault();
    });
  }
  setCursor(x, y, sticky) {
    const i = Math.round(this.idxAtX(x));
    if (i < 0 || i >= this.bars.length) { this.cursor = null; this.draw(); this.onCursor && this.onCursor(null); return; }
    this.cursor = { i, y }; this.sticky = !!sticky;
    this.draw(); this.onCursor && this.onCursor(this.bars[i], i, !!sticky);
  }
  idxAtX(x) { return this.end - this.count + (x - this.pad.l) / (this.plotW() / this.count) - 0.5 + 1; }
  xAt(i) { const bw = this.plotW() / this.count; return this.pad.l + (i - (this.end - this.count) - 0.5) * bw; }
  resize() {
    const r = this.host.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.w = Math.max(200, r.width); this.h = Math.max(220, r.height);
    this.cv.width = Math.round(this.w * dpr); this.cv.height = Math.round(this.h * dpr);
    this.cv.style.width = this.w + 'px'; this.cv.style.height = this.h + 'px';
    this.dpr = dpr;
    if (!this.sized) { this.sized = true; this.reset(false); }
    this.draw();
  }
  draw() { if (this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this._draw(); }); }
  _draw() {
    const { ctx: c, bars, st } = this; if (!this.w) return;
    const compact = this.w < 560;
    this.pad = { l: 6, r: compact ? 62 : 78, t: 14, b: 26 };
    const W = this.w, H = this.h, P = this.pad, pw = this.plotW(), ph = H - P.t - P.b;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const col = {
      ink: cssVar(['--ink', '--text'], '#1d1b16'), muted: cssVar(['--chart-axis', '--ink-3'], '#77736a'),
      line: cssVar(['--chart-grid', '--rule'], '#d9d4c7'), bg: cssVar(['--paper', '--bg'], '#f6f3ec'),
      bull: cssVar(['--chart-up', '--bull'], '#2f7d5b'), bear: cssVar(['--chart-down', '--bear'], '#b8452f'),
      band: cssVar(['--ink-3'], '#8b877d'), gann: cssVar(['--ink-2'], '#555'),
      accent: cssVar(['--chart-line', '--accent'], '#a0761c'),
      mono: cssVar(['--font-data'], '"IBM Plex Mono", ui-monospace, monospace'),
    };
    if (!bars.length) { c.fillStyle = col.muted; c.font = `13px ${col.mono}`; c.fillText('Bu sembol/TF için mum verisi yok.', 16, 30); return; }
    const i0 = Math.max(0, Math.floor(this.end - this.count)), i1 = Math.min(bars.length - 1, Math.ceil(this.end));
    let lo = Infinity, hi = -Infinity;
    for (let i = i0; i <= i1; i++) { if (bars[i].l < lo) lo = bars[i].l; if (bars[i].h > hi) hi = bars[i].h; }
    if (!isFinite(lo)) { lo = bars[bars.length - 1].l; hi = bars[bars.length - 1].h; }
    // pull in nearby levels so the structure is legible without crushing candles
    const span0 = hi - lo || hi * 0.01;
    const lv = st ? [st.prot, st.ext, st.q1, st.mid, st.q3, st.gL4, st.gM, st.gU4, this.ref && this.ref.level].filter(v => v != null) : [];
    for (const v of lv) if (v > lo - span0 * 0.35 && v < hi + span0 * 0.35) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const padY = (hi - lo) * 0.07 || 1; lo -= padY; hi += padY;
    const y = v => P.t + (hi - v) / (hi - lo) * ph;
    const bw = pw / this.count;

    // grid + price axis
    c.font = `${compact ? 10 : 11}px ${col.mono}`; c.textBaseline = 'middle';
    const step = niceStep((hi - lo) / Math.max(3, Math.floor(ph / 56)));
    c.strokeStyle = col.line; c.lineWidth = 1; c.fillStyle = col.muted;
    // level labels own the right gutter; grid prices yield where they would collide
    const lvAll = (st ? [st.prot, st.ext, st.gL4, st.gM, st.gU4] : []).concat(this.ref && this.ref.level != null ? [this.ref.level] : [], [bars[bars.length - 1].c]).filter(v => v != null);
    const taken = lvAll.map(v => Math.max(P.t + 7, Math.min(H - P.b - 7, y(v))));
    const lhG = compact ? 13 : 15;
    const offTop = lvAll.filter(v => y(v) < P.t + 7).length, offBot = lvAll.filter(v => y(v) > H - P.b - 7).length;
    const reservedTop = P.t + offTop * lhG + 4, reservedBot = H - P.b - offBot * lhG - 4;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      const yy = Math.round(y(v)) + 0.5;
      c.globalAlpha = 0.55; c.beginPath(); c.moveTo(P.l, yy); c.lineTo(W - P.r, yy); c.stroke(); c.globalAlpha = 1;
      if (!taken.some(t => Math.abs(t - yy) < 14) && yy > reservedTop && yy < reservedBot) c.fillText(fmtP(v, this.sym), W - P.r + 6, yy);
    }
    // time axis
    c.textBaseline = 'alphabetic';
    const tStep = Math.max(1, Math.round((compact ? 90 : 120) / bw));
    for (let i = Math.ceil((this.end - this.count) / tStep) * tStep; i <= i1; i += tStep) {
      if (i < 0) continue; const xx = this.xAt(i);
      c.fillText(fmtT(bars[i].t, this.tf === '1D' ? '1D' : this.tf), xx - 24, H - 8);
    }

    c.save(); c.beginPath(); c.rect(P.l, P.t, pw, ph); c.clip();
    // bias band, quarters, zone
    if (st && st.prot != null && st.ext != null) {
      const bLo = Math.min(st.prot, st.ext), bHi = Math.max(st.prot, st.ext);
      const x0 = P.l;
      c.fillStyle = col.band; c.globalAlpha = 0.06; c.fillRect(x0, y(bHi), W - P.r - x0, y(bLo) - y(bHi)); c.globalAlpha = 1;
      if (st.lock && st.bias) { // cheap/expensive zone only when target is locked
        const [zA, zB] = st.bias > 0 ? [bLo, st.q1] : [st.q3, bHi];
        c.fillStyle = st.bias > 0 ? col.bull : col.bear; c.globalAlpha = 0.14;
        c.fillRect(x0, y(zB), W - P.r - x0, y(zA) - y(zB)); c.globalAlpha = 1;
      }
      c.setLineDash([2, 4]); c.strokeStyle = col.band; c.globalAlpha = 0.8;
      for (const q of [st.q1, st.mid, st.q3]) hline(c, y(q), P.l, W - P.r);
      c.setLineDash([]); c.globalAlpha = 1;
    }
    // Gann73
    if (st) {
      c.strokeStyle = col.gann; c.lineWidth = 1.25; c.setLineDash([7, 4]);
      for (const g of [st.gL4, st.gU4]) if (g != null) hline(c, y(g), P.l, W - P.r);
      c.setLineDash([1.5, 3]); if (st.gM != null) hline(c, y(st.gM), P.l, W - P.r);
      c.setLineDash([]); c.lineWidth = 1;
    }
    // candles
    const cw = Math.max(1, Math.min(14, bw * 0.68));
    for (let i = i0; i <= i1; i++) {
      const b = bars[i], xx = this.xAt(i), up = b.c >= b.o;
      c.strokeStyle = c.fillStyle = up ? col.bull : col.bear;
      c.beginPath(); c.moveTo(Math.round(xx) + 0.5, y(b.h)); c.lineTo(Math.round(xx) + 0.5, y(b.l)); c.stroke();
      const top = y(Math.max(b.o, b.c)), hgt = Math.max(1, Math.abs(y(b.o) - y(b.c)));
      if (up && cw > 3) { c.fillStyle = col.bg; c.fillRect(xx - cw / 2, top, cw, hgt); c.strokeRect(Math.round(xx - cw / 2) + 0.5, Math.round(top) + 0.5, Math.round(cw) - 1, Math.max(1, Math.round(hgt) - 1)); }
      else c.fillRect(xx - cw / 2, top, cw, hgt);
    }
    // protected / target (solid, drawn over candles for legibility)
    if (st && st.prot != null) { c.strokeStyle = st.bias > 0 ? col.bull : st.bias < 0 ? col.bear : col.ink; c.lineWidth = 1.6; hline(c, y(st.prot), P.l, W - P.r); }
    if (st && st.ext != null) { c.strokeStyle = col.ink; c.lineWidth = 1.6; if (!st.lock) c.setLineDash([4, 3]); hline(c, y(st.ext), P.l, W - P.r); c.setLineDash([]); }
    c.lineWidth = 1;
    // narrative refutation level
    if (this.ref && this.ref.level != null) { c.strokeStyle = col.accent; c.lineWidth = 2; c.setLineDash([10, 3, 2, 3]); hline(c, y(this.ref.level), P.l, W - P.r); c.setLineDash([]); c.lineWidth = 1; }
    // anchor
    if (this.anchor) {
      const ai = bars.findIndex(b => b.t >= this.anchor);
      if (ai >= 0) { const xx = Math.round(this.xAt(ai)) + 0.5; c.strokeStyle = col.accent; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(xx, P.t); c.lineTo(xx, H - P.b); c.stroke(); c.setLineDash([]);
        c.fillStyle = col.accent; c.font = `600 10px ${col.mono}`; c.fillText('anlatı ⟶', xx + 4, P.t + 10); }
    }
    // events
    c.font = `600 ${compact ? 9 : 10}px ${col.mono}`; c.textAlign = 'center';
    for (const ev of this.events) {
      if (ev.i == null || ev.i < i0 || ev.i > i1) continue;
      const b = bars[ev.i], xx = this.xAt(ev.i), upEv = ev.dir > 0;
      const yy = upEv ? y(b.l) + 8 : y(b.h) - 8;
      c.fillStyle = upEv ? col.bull : col.bear;
      c.beginPath();
      if (upEv) { c.moveTo(xx, yy); c.lineTo(xx - 5, yy + 8); c.lineTo(xx + 5, yy + 8); } else { c.moveTo(xx, yy); c.lineTo(xx - 5, yy - 8); c.lineTo(xx + 5, yy - 8); }
      c.closePath(); c.fill();
      c.fillText(ev.kind + (ev.scope === 'bias' ? '·HTF' : ''), xx, upEv ? yy + 19 : yy - 12);
    }
    c.textAlign = 'left';
    // crosshair
    if (this.cursor) {
      const xx = Math.round(this.xAt(this.cursor.i)) + 0.5; c.strokeStyle = col.muted; c.setLineDash([2, 2]);
      c.beginPath(); c.moveTo(xx, P.t); c.lineTo(xx, H - P.b); c.stroke(); c.setLineDash([]);
    }
    c.restore();

    // right-edge level labels (with off-screen arrows)
    const labels = [];
    if (st) {
      if (st.prot != null) labels.push({ v: st.prot, t: 'protected', col: st.bias > 0 ? col.bull : st.bias < 0 ? col.bear : col.ink, strong: true });
      if (st.ext != null) labels.push({ v: st.ext, t: st.lock ? 'target' : 'uç·onaysız', col: col.ink, strong: true });
      if (st.gU4 != null) labels.push({ v: st.gU4, t: 'U4', col: col.gann });
      if (st.gM != null) labels.push({ v: st.gM, t: 'MID', col: col.gann });
      if (st.gL4 != null) labels.push({ v: st.gL4, t: 'L4', col: col.gann });
    }
    if (this.ref && this.ref.level != null) labels.push({ v: this.ref.level, t: 'çürütme', col: col.accent, strong: true });
    const last = bars[bars.length - 1];
    labels.push({ v: last.c, t: '', col: last.c >= last.o ? col.bull : col.bear, strong: true, price: true });
    placeLabels(c, labels, y, P, W, H, this.sym, col, compact);
  }
  destroy() { this.ro.disconnect(); cancelAnimationFrame(this.raf); this.cv.remove(); }
}
function hline(c, yy, x0, x1) { yy = Math.round(yy) + 0.5; c.beginPath(); c.moveTo(x0, yy); c.lineTo(x1, yy); c.stroke(); }
function niceStep(raw) { const p = Math.pow(10, Math.floor(Math.log10(raw))); const n = raw / p; return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p; }
function placeLabels(c, labels, y, P, W, H, sym, col, compact) {
  const top = P.t + 7, bot = H - P.b - 7, lh = compact ? 13 : 15;
  const items = labels.map(l => { const yy = y(l.v); return { ...l, off: yy < P.t ? -1 : yy > H - P.b ? 1 : 0, y0: Math.max(top, Math.min(bot, yy)) }; }).sort((a, b) => a.y0 - b.y0);
  for (let i = 1; i < items.length; i++) if (items[i].y0 - items[i - 1].y0 < lh) items[i].y0 = items[i - 1].y0 + lh;
  for (let i = items.length - 2; i >= 0; i--) if (items[i + 1].y0 > bot && items[i].y0 > items[i + 1].y0 - lh) items[i].y0 = Math.min(items[i].y0, items[i + 1].y0 - lh);
  c.font = `${compact ? 9 : 10}px ${col.mono}`; c.textBaseline = 'middle';
  for (const it of items) {
    const x = W - P.r + 2, w = P.r - 4;
    c.fillStyle = it.price ? it.col : col.bg; c.globalAlpha = it.price ? 1 : 0.92;
    c.fillRect(x, it.y0 - lh / 2 + 1, w, lh - 2); c.globalAlpha = 1;
    if (!it.price) { c.strokeStyle = it.col; c.strokeRect(x + 0.5, it.y0 - lh / 2 + 1.5, w - 1, lh - 3); }
    c.fillStyle = it.price ? col.bg : it.col;
    const arrow = it.off < 0 ? '↑' : it.off > 0 ? '↓' : '';
    const SHORT = { protected: 'prot', target: 'tgt', 'uç·onaysız': 'uç?', 'çürütme': 'çürüt' };
    const txt = it.price ? fmtP(it.v, sym) : `${arrow}${compact ? (SHORT[it.t] || it.t) : it.t}`;
    c.fillText(txt, x + 4, it.y0 + 0.5);
  }
}

// ───────────────────────── reflexive analysis ─────────────────────────
function levelsOf(st) {
  if (!st) return [];
  const L = [
    ['protected', st.prot], [st.lock ? 'target' : 'uç (onaysız)', st.ext], ['q1', st.q1], ['mid', st.mid], ['q3', st.q3],
    ['Gann L4', st.gL4], ['Gann MID', st.gM], ['Gann U4', st.gU4],
  ];
  return L.filter(([, v]) => v != null);
}
function priceSince(bars, anchorMs, st, events) {
  if (!bars.length) return { none: 'nodata' };
  if (!anchorMs) return { none: 'noanchor' };
  const ai = bars.findIndex(b => b.t >= anchorMs);
  if (ai < 0) return { none: 'future', last: bars[bars.length - 1] };
  const a = bars[ai], last = bars[bars.length - 1];
  let hi = -Infinity, lo = Infinity, hiT, loT;
  for (let i = ai; i < bars.length; i++) { if (bars[i].h > hi) { hi = bars[i].h; hiT = bars[i].t; } if (bars[i].l < lo) { lo = bars[i].l; loT = bars[i].t; } }
  const broke = [], held = [];
  for (const [name, v] of levelsOf(st)) {
    const side = Math.sign(a.c - v) || 1; // which side the anchor close was on
    let br = null;
    for (let i = ai + 1; i < bars.length; i++) if (Math.sign(bars[i].c - v) === -side) { br = bars[i]; break; }
    if (br) broke.push({ name, v, dir: -side, t: br.t, c: br.c }); else held.push({ name, v, side, dist: pct(last.c, v) });
  }
  broke.sort((x, y) => x.t - y.t);
  const evs = events.filter(e => e.i != null && e.i >= ai);
  return { a, ai, last, n: bars.length - ai, move: pct(a.c, last.c), hi, lo, hiT, loT, broke, held, evs };
}
function verdict(bars, anchorMs, ref) {
  if (!ref || ref.level == null || !ref.dir) return { kind: 'none' };
  if (!bars.length) return { kind: 'nodata' };
  const ai = anchorMs ? bars.findIndex(b => b.t >= anchorMs) : -1;
  if (ai < 0) return { kind: 'pending' };
  for (let i = ai; i < bars.length; i++) {
    const c = bars[i].c;
    if ((ref.dir === 'below' && c < ref.level) || (ref.dir === 'above' && c > ref.level)) return { kind: 'refuted', bar: bars[i], n: i - ai };
  }
  const last = bars[bars.length - 1];
  return { kind: 'standing', last, dist: pct(last.c, ref.level), n: bars.length - ai };
}

// ───────────────────────── render ─────────────────────────
function skeleton(root) {
  root.innerHTML = `
  <section class="lp" aria-labelledby="lp-h">
    <header class="lp-head">
      <h1 id="lp-h">Döngü <span class="lp-sub" lang="en">reflexive loop monitor</span></h1>
      <div class="lp-pick">
        <div class="lp-seg lp-syms" role="tablist" aria-label="Enstrüman">${SYMS.map(s => `<button role="tab" data-sym="${s}">${s}</button>`).join('')}</div>
        <div class="lp-seg lp-tfs" role="tablist" aria-label="Zaman dilimi">${TFS.map(t => `<button role="tab" data-tf="${t}">${t}</button>`).join('')}</div>
      </div>
    </header>
    <div class="lp-strip" aria-live="polite"></div>
    <div class="lp-chartwrap">
      <div class="lp-chart"></div>
      <div class="lp-readout" aria-live="off"></div>
      <div class="lp-zoom" role="group" aria-label="Grafik yakınlaştırma">
        <button data-z="in" aria-label="Yakınlaştır">+</button><button data-z="out" aria-label="Uzaklaştır">−</button><button data-z="reset" aria-label="Sıfırla">⟲</button>
      </div>
    </div>
    <ul class="lp-legend" aria-label="Grafik açıklaması"></ul>
    <section class="lp-loop" aria-labelledby="lp-loop-h">
      <h2 id="lp-loop-h" class="lp-loop-h">Refleksif döngü <span>anlatı → fiyat → hüküm → anlatı</span></h2>
      <div class="lp-cols">
        <article class="lp-col lp-narr"></article>
        <article class="lp-col lp-price"></article>
        <article class="lp-col lp-verdict"></article>
      </div>
    </section>
  </section>`;
}

function narrFor(sym) { return (S.narr[sym] = S.narr[sym] || { text: '', anchor: null, refLevel: null, refDir: 'below', ledgerId: '', updated: null }); }

function renderStrip() {
  const st = S.st, el = S.root.querySelector('.lp-strip'), sym = S.sym;
  if (!st) { el.innerHTML = `<p class="lp-muted">${S.stateErr ? 'state.json yüklenemedi.' : `${sym} ${S.tf} için indikatör durumu yok.`}</p>`; return; }
  const biasTxt = st.bias > 0 ? 'LONG' : st.bias < 0 ? 'SHORT' : '—';
  const zoneTxt = st.inZone ? (st.zoneSide === 'cheap' || st.bias > 0 ? 'UCUZ bölgede' : 'PAHALI bölgede') : st.lock ? 'bölge dışında · bekle' : 'hedef onaysız · bölge yok';
  const stars = st.stars ? '★'.repeat(st.stars) : '';
  const evc = evOf(st.lastChartEv, 'chart'), evb = evOf(st.lastBiasEv, 'bias');
  const evTxt = e => e ? `${e.kind} ${e.dir > 0 ? '↑' : '↓'} · ${fmtT(e.t, '1h')}` : '—';
  el.innerHTML = `
    <dl class="lp-kv">
      <div class="lp-bias b${st.bias}"><dt lang="en">bias${st.biasTf ? ` <small>${esc(st.biasTf)}</small>` : ''}</dt><dd>${biasTxt}</dd></div>
      <div><dt lang="en">target</dt><dd>${st.lock ? 'kilitli' : 'onaysız'}</dd></div>
      <div><dt>bölge</dt><dd class="${st.inZone ? 'hot' : ''}">${zoneTxt} ${stars ? `<span class="lp-stars" title="teyit sayısı">${stars}</span>` : ''}</dd></div>
      <div><dt lang="en">pos</dt><dd class="lp-num">${st.pos != null ? st.pos.toFixed(3) : '—'}</dd></div>
      <div><dt>son yapı olayı</dt><dd class="lp-num">${evTxt(evc)}</dd></div>
      <div><dt>son <span lang="en">bias</span> olayı</dt><dd class="lp-num">${evTxt(evb)}</dd></div>
    </dl>
    <p class="lp-asof">${st.barT ? `son bar ${fmtT(st.barT, '1h', true)} UTC` : ''}${st.ageH != null ? ` · veri yaşı ${Math.round(st.ageH)} sa` : ''}${st.stale ? ' · <b>bias bayat</b>' : ''}</p>`;
}

function renderLegend() {
  const st = S.st, sym = S.sym;
  const li = (cls, t, v) => `<li><i class="lp-sw ${cls}"></i>${t}${v != null ? ` <span class="lp-num">${fmtP(v, sym)}</span>` : ''}</li>`;
  const items = [];
  if (st) {
    items.push(li('sw-prot b' + st.bias, 'protected', st.prot));
    items.push(li('sw-tgt' + (st.lock ? '' : ' dash'), st.lock ? 'target (kilitli)' : 'uç (onaysız)', st.ext));
    items.push(li('sw-q', 'çeyrekler q1 · mid · q3'));
    if (st.lock && st.bias) items.push(li('sw-zone b' + st.bias, st.bias > 0 ? 'ucuz bölge (long ara)' : 'pahalı bölge (short ara)'));
    items.push(li('sw-gann', 'Gann73 L4 / U4', null), li('sw-gmid', 'Gann73 MID', null));
  }
  items.push(li('sw-ev', 'BOS / MSB'));
  const n = narrFor(sym); if (n.refLevel != null) items.push(li('sw-ref', 'anlatının çürütme seviyesi', n.refLevel));
  S.root.querySelector('.lp-legend').innerHTML = items.join('');
}

function renderLoop() {
  const sym = S.sym, n = narrFor(sym), bars = S.bars;
  const entries = ledgerEntries().filter(e => instMatch(e, sym));
  const linked = entries.find(e => e.id === n.ledgerId) || (n.ledgerId ? ledgerEntries().find(e => e.id === n.ledgerId) : null);
  const anchorVal = n.anchor ? new Date(n.anchor).toISOString().slice(0, 16) : '';
  const lastEv = S.events.filter(e => e.i != null).sort((a, b) => b.i - a.i)[0];

  // Narrative
  const narr = S.root.querySelector('.lp-narr');
  narr.innerHTML = `
    <header><span class="lp-step">1</span><h3>Anlatı <small>narrative</small></h3></header>
    <p class="lp-help">Piyasanın şu an kendine anlattığı hikâye ne? Kısa yaz; sonra neyin onu çürüteceğini söyle.</p>
    <label class="lp-f"><span class="vh">Anlatı</span>
      <textarea class="lp-text" rows="5" placeholder="ör. Fed gevşiyor, dolar zayıf; altın her düşüşte alınıyor. Piyasa 4h ucuz bölgede long arıyor.">${esc(n.text)}</textarea></label>
    <fieldset class="lp-ref">
      <legend>Çürütme koşulu</legend>
      <div class="lp-refrow">
        <span>${esc(S.tf)} kapanış</span>
        <select class="lp-refdir" aria-label="yön"><option value="below" ${n.refDir === 'below' ? 'selected' : ''}>altında</option><option value="above" ${n.refDir === 'above' ? 'selected' : ''}>üstünde</option></select>
        <input class="lp-reflevel" type="number" inputmode="decimal" step="any" value="${n.refLevel ?? ''}" placeholder="seviye" aria-label="çürütme seviyesi">
        <span>olursa anlatı çürür.</span>
      </div>
      ${S.st ? `<div class="lp-quick" aria-label="Seviye öner">${levelsOf(S.st).map(([nm, v]) => `<button type="button" data-lvl="${v}">${esc(nm)}</button>`).join('')}</div>` : ''}
    </fieldset>
    <label class="lp-f lp-anchor"><span>Anlatı tarihi (çapa, UTC)</span>
      <input type="datetime-local" class="lp-anch" value="${anchorVal}">
      <button type="button" class="lp-btn lp-anch-cur" ${S.sel ? '' : 'disabled'} title="Grafikte bir muma dokun, sonra buraya bas">seçili mum${S.sel ? ` · ${fmtT(S.sel.t, S.tf)}` : ''}</button>
    </label>
    ${lastEv ? `<button type="button" class="lp-textbtn lp-anch-ev" data-t="${lastEv.t}">çapayı son ${esc(lastEv.kind)} olayına al (${fmtT(lastEv.t, S.tf)})</button>` : ''}
    <div class="lp-actions">
      <button type="button" class="lp-btn lp-primary lp-save">Anlatıyı kaydet</button>
      <span class="lp-saved">${n.updated ? `kaydedildi ${fmtT(toMs(n.updated), '1h', true)}` : 'yalnızca bu tarayıcıda saklanır'}</span>
    </div>`;

  // Price
  const ps = priceSince(bars, n.anchor, S.st, S.events);
  const price = S.root.querySelector('.lp-price');
  let body;
  if (ps.none === 'nodata') body = `<p class="lp-muted">Mum verisi yok.</p>`;
  else if (ps.none === 'noanchor') body = `<p class="lp-muted">Önce anlatıya bir tarih (çapa) ver. Fiyat o andan itibaren ölçülür.</p>`;
  else if (ps.none === 'future') body = `<p class="lp-muted">Çapa son veriden (${fmtT(ps.last.t, S.tf, true)}) sonra. Fiyatın cevabı bir sonraki veri build'inde gelir.</p>`;
  else body = `
    <p class="lp-move ${ps.move >= 0 ? 'up' : 'dn'}"><span class="lp-num">${fmtPct(ps.move)}</span> <small>${ps.n} bar · ${fmtP(ps.a.c, sym)} → ${fmtP(ps.last.c, sym)}</small></p>
    <p class="lp-range lp-num">tepe ${fmtP(ps.hi, sym)} <small>(${fmtPct(pct(ps.a.c, ps.hi))})</small> · dip ${fmtP(ps.lo, sym)} <small>(${fmtPct(pct(ps.a.c, ps.lo))})</small></p>
    <h4>Kırılan seviyeler <small>(kapanışla)</small></h4>
    ${ps.broke.length ? `<ul class="lp-lv">${ps.broke.map(b => `<li class="${b.dir > 0 ? 'up' : 'dn'}"><b>${esc(b.name)}</b> <span class="lp-num">${fmtP(b.v, sym)}</span> ${b.dir > 0 ? '↑ yukarı' : '↓ aşağı'} <small>${fmtT(b.t, S.tf)}</small></li>`).join('')}</ul>` : `<p class="lp-muted">Çapadan beri hiçbir yapı seviyesi kapanışla kırılmadı.</p>`}
    ${ps.held.length ? `<h4>Sağlam</h4><ul class="lp-lv held">${ps.held.map(b => `<li><b>${esc(b.name)}</b> <span class="lp-num">${fmtP(b.v, sym)}</span> <small>${fmtPct(b.dist)} uzakta</small></li>`).join('')}</ul>` : ''}
    <h4>Yapı olayları</h4>
    ${ps.evs.length ? `<p class="lp-num">${ps.evs.map(e => `${e.kind}${e.dir > 0 ? '↑' : '↓'} ${fmtT(bars[e.i].t, S.tf)}`).join(' · ')}</p>` : `<p class="lp-muted">Çapadan beri veride BOS/MSB işareti yok.</p>`}`;
  price.innerHTML = `<header><span class="lp-step">2</span><h3>Fiyat <small>price · ${esc(S.tf)}</small></h3></header>${body}`;

  // Verdict
  const v = verdict(bars, n.anchor, n.refLevel != null ? { level: n.refLevel, dir: n.refDir } : null);
  const vd = S.root.querySelector('.lp-verdict');
  let vb;
  if (v.kind === 'none') vb = `<p class="lp-vword none">Hüküm yok</p><p>Anlatının sayısal bir çürütme koşulu yok. Koşulsuz bir anlatı test edilemez; sadece bir hikâyedir.</p>`;
  else if (v.kind === 'nodata') vb = `<p class="lp-vword none">Veri yok</p>`;
  else if (v.kind === 'pending') vb = `<p class="lp-vword none">Bekliyor</p><p>Çapa yok ya da son veriden sonra.</p>`;
  else if (v.kind === 'refuted') vb = `<p class="lp-vword refuted">Çürüdü <small>refuted</small></p><p>${esc(S.tf)} kapanış <span class="lp-num">${fmtP(v.bar.c, sym)}</span>, ${fmtT(v.bar.t, S.tf, true)} — seviye <span class="lp-num">${fmtP(n.refLevel, sym)}</span> ${n.refDir === 'below' ? 'altında' : 'üstünde'} (${v.n}. bar). Anlatının kendi koşulu gerçekleşti.</p>`;
  else vb = `<p class="lp-vword standing">Dayanıyor <small>not refuted · ${v.n} bar</small></p><p>Hiçbir ${esc(S.tf)} kapanışı <span class="lp-num">${fmtP(n.refLevel, sym)}</span> ${n.refDir === 'below' ? 'altına' : 'üstüne'} geçmedi. Son kapanışın seviyeye uzaklığı <span class="lp-num">${Math.abs(v.dist).toFixed(2)}%</span>. Bu doğrulama değil, henüz çürütülmemek.</p>`;

  const opts = entries.map(e => `<option value="${esc(e.id)}" ${e.id === n.ledgerId ? 'selected' : ''}>[${esc(e.status)}] ${esc((e.claim || e.id).slice(0, 70))}</option>`).join('');
  const canMark = linked && linked.status === 'open' && v.kind === 'refuted';
  vd.innerHTML = `<header><span class="lp-step">3</span><h3>Hüküm <small>verdict</small></h3></header>
    ${vb}
    <div class="lp-link">
      <label class="lp-f"><span>Defter kaydı</span>
        <select class="lp-ledger"><option value="">— bağlı değil —</option>${opts}</select></label>
      ${linked ? `<div class="lp-linked"><span class="lg-badge st-${linked.status[0]}">${esc(linked.status)}</span>
         <p class="lp-lref"><span>çürütme koşulu:</span> ${esc(linked.refutation)}</p>
         <a class="lp-btn" href="#/ledger?id=${encodeURIComponent(linked.id)}">Defterde aç →</a>
         ${canMark ? `<button type="button" class="lp-btn lp-danger lp-mark">Defterde “refuted” işaretle</button>` : ''}</div>`
      : `<button type="button" class="lp-btn lp-newentry" ${n.refLevel != null && n.text.trim() ? '' : 'disabled'}>Anlatıyı deftere varsayım olarak yaz</button>
         ${entries.length ? '' : `<p class="lp-muted">${esc(sym)} için defterde kayıt yok.</p>`}`}
    </div>`;
}

function collectNarrForm() {
  const r = S.root, n = narrFor(S.sym);
  n.text = r.querySelector('.lp-text').value;
  n.refDir = r.querySelector('.lp-refdir').value;
  n.refLevel = num(r.querySelector('.lp-reflevel').value);
  const a = r.querySelector('.lp-anch').value;
  n.anchor = a ? Date.parse(a + ':00Z') : n.anchor;
  return n;
}
function saveNarr(silent) {
  const n = collectNarrForm();
  if (!n.anchor && S.bars.length) n.anchor = S.bars[S.bars.length - 1].t; // default: latest bar (baked data)
  n.updated = new Date().toISOString();
  lsSet(NARR_KEY, S.narr);
  if (!silent) refresh();
}

function computeEvents() {
  const bars = S.bars; const out = [];
  const add = e => { if (!e || e.t == null) return; let i = bars.findIndex(b => b.t >= e.t); if (i < 0) return; if (bars[i].t !== e.t && i > 0 && e.t - bars[i - 1].t < bars[i].t - e.t) i--; out.push({ ...e, i }); };
  for (const e of S.rawEvents) add(normEvent(e, 'chart'));
  if (S.st) {
    for (const e of S.st.events) add(normEvent(e, 'chart'));
    add(evOf(S.st.lastChartEv, 'chart'));
    add(evOf(S.st.lastBiasEv, 'bias'));
  }
  const seen = new Set();
  return out.filter(e => { const k = e.i + e.kind + e.dir + e.scope; if (seen.has(k)) return false; seen.add(k); return true; });
}

async function refresh() {
  const { sym, tf } = S;
  S.root.querySelectorAll('[data-sym]').forEach(b => { b.setAttribute('aria-selected', b.dataset.sym === sym); b.classList.toggle('is-on', b.dataset.sym === sym); });
  S.root.querySelectorAll('[data-tf]').forEach(b => { b.setAttribute('aria-selected', b.dataset.tf === tf); b.classList.toggle('is-on', b.dataset.tf === tf); });
  S.st = normState(findState(S.state, sym, tf));
  const cd = await loadCandles(sym, tf);
  if (!S || S.sym !== sym || S.tf !== tf) return;
  S.bars = cd.bars; S.rawEvents = cd.events;
  S.events = computeEvents();
  const n = narrFor(sym);
  renderStrip(); renderLegend(); renderLoop();
  S.chart.setData({ bars: S.bars, st: S.st, events: S.events, sym, tf, anchor: n.anchor, ref: n.refLevel != null ? { level: n.refLevel, dir: n.refDir } : null });
  S.sel = null; onReadout(null);
  if (!cd.bars.length) S.root.querySelector('.lp-readout').textContent = `candles/${sym}_${tf}.json bulunamadı`;
}

function onReadout(b, i, sticky) {
  const el = S.root.querySelector('.lp-readout');
  if (sticky && b) { S.sel = b; const btn = S.root.querySelector('.lp-anch-cur'); if (btn) { btn.disabled = false; btn.textContent = `seçili mum · ${fmtT(b.t, S.tf)}`; } }
  if (!b) { const l = S.bars[S.bars.length - 1]; el.innerHTML = l ? readoutHtml(l, S.bars.length - 1) : ''; return; }
  el.innerHTML = readoutHtml(b, i);
}
function readoutHtml(b, i) {
  const p = S.bars[i - 1]; const ch = p ? pct(p.c, b.c) : 0; const s = S.sym;
  return `<span>${fmtT(b.t, S.tf, true)}</span> <span>O ${fmtP(b.o, s)}</span> <span>H ${fmtP(b.h, s)}</span> <span>L ${fmtP(b.l, s)}</span> <span>C ${fmtP(b.c, s)}</span> <span class="${ch >= 0 ? 'up' : 'dn'}">${fmtPct(ch)}</span>`;
}

function onClick(ev) {
  const t = ev.target.closest('button'); if (!t || !S) return;
  if (t.dataset.sym) { if (S.root.querySelector('.lp-text')) collectNarrForm(); S.sym = t.dataset.sym; S.sel = null; lsSet(SEL_KEY, { sym: S.sym, tf: S.tf }); refresh(); return; }
  if (t.dataset.tf) { collectNarrForm(); S.tf = t.dataset.tf; S.sel = null; lsSet(SEL_KEY, { sym: S.sym, tf: S.tf }); refresh(); return; }
  if (t.dataset.z) { const z = t.dataset.z; if (z === 'in') S.chart.zoom(0.75); else if (z === 'out') S.chart.zoom(1.33); else S.chart.reset(); return; }
  if (t.dataset.lvl) { S.root.querySelector('.lp-reflevel').value = t.dataset.lvl; collectNarrForm(); return; }
  if (t.classList.contains('lp-anch-ev')) { const b = S.bars.find(x => x.t >= +t.dataset.t); if (b) { S.root.querySelector('.lp-anch').value = new Date(b.t).toISOString().slice(0, 16); onChange({ target: S.root.querySelector('.lp-anch') }); } return; }
  if (t.classList.contains('lp-anch-cur') && S.sel) { S.root.querySelector('.lp-anch').value = new Date(S.sel.t).toISOString().slice(0, 16); return; }
  if (t.classList.contains('lp-save')) { saveNarr(); return; }
  if (t.classList.contains('lp-mark')) {
    const n = narrFor(S.sym); const local = lsGet(LEDGER_KEY, { overrides: {}, removed: [] });
    const cur = ledgerEntries().find(e => e.id === n.ledgerId); if (!cur) return;
    const v = verdict(S.bars, n.anchor, { level: n.refLevel, dir: n.refDir });
    local.overrides[cur.id] = { ...cur, status: 'refuted', closed: new Date().toISOString().slice(0, 10), note: (cur.note ? cur.note + ' · ' : '') + `Döngü: ${S.tf} kapanış ${fmtP(v.bar && v.bar.c, S.sym)} (${fmtT(v.bar && v.bar.t, S.tf, true)})` };
    lsSet(LEDGER_KEY, local); renderLoop(); return;
  }
  if (t.classList.contains('lp-newentry')) {
    const n = collectNarrForm(); if (n.refLevel == null || !n.text.trim()) return;
    if (!n.anchor && S.bars.length) n.anchor = S.bars[S.bars.length - 1].t;
    const local = lsGet(LEDGER_KEY, { overrides: {}, removed: [] });
    const id = 'u-' + Date.now().toString(36);
    local.overrides[id] = { id, claim: n.text.trim().slice(0, 280), instruments: [S.sym], tfs: [S.tf], status: 'open', summary: '', studyVerdict: '', testable: null,
      evidence: [{ label: `#/loop?sym=${S.sym}&tf=${S.tf}`, href: `#/loop?sym=${S.sym}&tf=${S.tf}` }],
      refutation: `${S.tf} kapanış ${fmtP(n.refLevel, S.sym)} ${n.refDir === 'below' ? 'altında' : 'üstünde'} olursa çürür`, created: new Date(n.anchor).toISOString().slice(0, 10), deadline: '', closed: '', note: '', origin: 'loop' };
    lsSet(LEDGER_KEY, local); n.ledgerId = id; n.updated = new Date().toISOString(); lsSet(NARR_KEY, S.narr); renderLoop();
  }
}
function onChange(ev) {
  if (!S) return;
  const t = ev.target;
  if (t.classList.contains('lp-ledger')) { collectNarrForm(); narrFor(S.sym).ledgerId = t.value; lsSet(NARR_KEY, S.narr); renderLoop(); return; }
  if (t.classList.contains('lp-reflevel') || t.classList.contains('lp-refdir') || t.classList.contains('lp-anch')) {
    collectNarrForm(); renderLegend();
    const n = narrFor(S.sym);
    S.chart.setData({ bars: S.bars, st: S.st, events: S.events, sym: S.sym, tf: S.tf, anchor: n.anchor, ref: n.refLevel != null ? { level: n.refLevel, dir: n.refDir } : null });
  }
}

export async function mount(root, ctx) {
  S = { root, ctx, cache: {}, bars: [], rawEvents: [], events: [], st: null, sel: null, ledgerSeed: [] };
  const sel = lsGet(SEL_KEY, {});
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const rp = (ctx.route && ctx.route.params) || {}, path = (ctx.route && ctx.route.path) || [];
  const tfIn = rp.tf || params.get('tf') || path[1];
  S.sym = String(rp.sym || params.get('sym') || path[0] || sel.sym || 'XAUUSD').toUpperCase();
  S.tf = (tfIn && Object.keys(TF_ALIASES).find(k => TF_ALIASES[k].map(a => a.toLowerCase()).includes(String(tfIn).toLowerCase()))) || sel.tf || '4h';
  S.narr = lsGet(NARR_KEY, {});
  if (!SYMS.includes(S.sym)) S.sym = 'XAUUSD'; if (!TFS.includes(S.tf)) S.tf = '4h';
  root.classList.add('view-loop');
  skeleton(root);
  S.chart = new CandleChart(root.querySelector('.lp-chart'), onReadout);
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  S.themeObs = new MutationObserver(() => S && S.chart.draw());
  S.themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  if (ctx.onTheme) ctx.onTheme(() => S && S.chart.draw());
  const [st, ls] = await Promise.allSettled([ctx.data('state'), ctx.data('ledger.seed')]);
  if (!S) return;
  if (st.status === 'fulfilled') S.state = st.value; else S.stateErr = true;
  if (ls.status === 'fulfilled') S.ledgerSeed = seedList(ls.value).map(normEntry);
  await refresh();
  if (S) onReadout(null);
}

export function unmount() {
  if (!S) return;
  try { if (S.root.querySelector('.lp-text')) { collectNarrForm(); lsSet(NARR_KEY, S.narr); } } catch (e) {}
  S.root.removeEventListener('click', onClick); S.root.removeEventListener('change', onChange);
  S.themeObs.disconnect();
  S.chart.destroy(); S.root.classList.remove('view-loop'); S.root.innerHTML = '';
  S = null;
}

