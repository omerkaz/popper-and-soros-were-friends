// Atlas — Explore surface. One graph of everything we know (ontology + mentor KB + research),
// drawn on a single <canvas> with a hand-written force layout (no library).
//
// Contract: mount(root, ctx) / update(route, ctx) / unmount().  Data: ctx.data('graph').
// Deep links: #/atlas?node=<id>  and  #/atlas/<id>  (the palette uses the second form).
//
// Performance posture for 150–400 nodes on a phone:
//   · layout runs in rAF slices (≤7 ms/frame), cools to a stop, then the canvas only redraws on input;
//   · the settled layout is cached in localStorage (keyed by graph signature) → revisits are instant;
//   · repulsion uses a uniform grid (only nearby cells interact) → ~O(n) per tick;
//   · edges and nodes are batched into one Path2D per style; labels are level-of-detail.

import { esc, fold, score } from '../js/util.js';

// ── visual vocabulary ───────────────────────────────────────────────────────
// Graph links are called "bağ" in the UI; "edge" is reserved for the trading meaning
// ("edge yok" = research found no edge). Popperian theme: a refutation is the loudest line.
const LINK_STYLES = [
  // key (= pipeline edge kind), regex fallback for unknown kinds, UI label, dash, width, colour token, end marker
  { key: 'refutes',      re: /refut|falsif|contradict|curut|yanlis|celis|reject|no.?edge/, tr: 'çürütür',   dash: [],     w: 2.6, tok: '--bear',   end: 'bar' },
  { key: 'supports',     re: /support|corrobor|confirm|evidence|destek|dogrul|teyit/,     tr: 'destekler', dash: [],     w: 1.5, tok: '--bull',   end: 'arrow' },
  { key: 'example_of',   re: /example|instance|ornek|case|vaka/,                           tr: 'örneği',    dash: [5, 3], w: 1.2, tok: '--accent', end: 'arrow' },
  { key: 'depends_on',   re: /depend|requires|uses|dayan|bagli|needs/,                     tr: 'dayanır',   dash: [],     w: 1,   tok: '--ink-3',  end: 'arrow' },
  { key: 'derived_from', re: /derived|source|cite|kaynak|from|lesson|frame/,               tr: 'kaynağı',   dash: [],     w: 0.8, tok: '--rule-2', end: 'none' },
  { key: 'related',      re: /.*/,                                                         tr: 'ilişkili',  dash: [2, 2], w: 1,   tok: '--ink-3',  end: 'none' },
];
// type order fixes shape + tint: the claims first, then the vocabulary, then the plumbing
const TYPE_ORDER = ['finding', 'concept', 'rule', 'instrument', 'source'];
const TYPE_TR = { finding: { label: 'bulgu', desc: 'test edilmiş ya da edilecek iddia (ontology + research)' }, concept: { label: 'kavram', desc: 'ontology kavramı ya da mentor sözlüğü terimi' },
  rule: { label: 'kural', desc: 'yöntem kuralı' }, instrument: { label: 'enstrüman', desc: 'araştırmalarda kullanılan sembol' }, source: { label: 'kaynak', desc: 'rapor, ders, dosya' } };
const SHAPES = ['diamond', 'circle', 'square', 'hexagon', 'triangle', 'pentagon', 'tri-down', 'star'];
const NO_EDGE_RE = /no.?edge|edge.?yok|negative|negatif|refuted|yanlislandi|curutul|null|^y$|^none$|^no$/;

// ── module state (one mount at a time) ───────────────────────────────────────
let S = null;

export async function mount(root, ctx) {
  root.classList.add('is-bleed', 'view-atlas');
  root.innerHTML = skeleton();
  const raw = await ctx.data('graph').catch((e) => ({ __error: e }));
  if (ctx.signal.aborted) return;
  if (raw.__error) {
    root.querySelector('.atl-stage').innerHTML = `
      <div class="psf-empty atl-empty" role="alert">
        <p class="psf-label">veri yok · data/graph.json</p>
        <h1 class="psf-h1">Harita henüz üretilmedi</h1>
        <p><code>python3 build.py</code> çalıştırıldığında Atlas buraya çizilir. (${esc(raw.__error.message)})</p>
      </div>`;
    return;
  }
  const G = normalize(raw);
  S = createState(root, ctx, G);
  wire(S);
  layoutStart(S);
  applyRoute(S, ctx.route);
  ctx.commands.register([
    { id: 'atlas-fit', label: 'Atlas: haritayı sığdır', group: 'Atlas', run: () => fit(S, true) },
    { id: 'atlas-noedge', label: 'Atlas: yalnız edge’i olmayanlar', group: 'Atlas', run: () => toggleNoEdge(S) },
    { id: 'atlas-relayout', label: 'Atlas: yerleşimi yeniden hesapla', group: 'Atlas', run: () => relayout(S) },
  ]);
}

export function update(route, ctx) {
  if (!S) return;
  S.ctx = ctx;
  applyRoute(S, route);
}

export function unmount() {
  if (!S) return;
  cancelAnimationFrame(S.raf);
  S.ro?.disconnect();
  S = null;
}

// ── data normalisation (tolerant: the pipeline owns the schema) ─────────────
function normalize(raw) {
  const g = raw.graph || raw;
  const types = raw.types || g.types || {};
  const kinds = raw.edge_kinds || raw.link_kinds || g.edge_kinds || {};
  const nodes = [];
  const byId = new Map();
  for (const n of g.nodes || []) {
    if (n == null || n.id == null) continue;
    const id = String(n.id);
    if (byId.has(id)) continue;
    const type = String(n.type || n.kind || n.group || 'düğüm');
    const node = {
      id, type,
      label: String(n.label || n.name || n.title || id),
      summary: n.summary || n.body || n.description || n.definition || '',
      status: n.status || null,
      verdict: n.verdict || null,
      falsifier: n.falsifier || n.refutation || null,
      evidence: n.evidence || null,
      sources: [].concat(n.sources || n.source_ids || n.cites || []).filter(Boolean),
      tags: [].concat(n.tags || []),
      layer: n.group_label || n.layer || n.section || null,
      n: n.N ?? n.n ?? null, ci: n.ci ?? null,
      claim: n.claim || null, oos: n.in_out_of_sample || null, study: n.study || null, origin: n.origin || null,
      raw: n,
      x: 0, y: 0, vx: 0, vy: 0, deg: 0, r: 6, links: [],
    };
    nodes.push(node);
    byId.set(id, node);
  }
  const links = [];
  const seen = new Set();
  for (const e of g.edges || g.links || []) {
    const s = byId.get(String(e.source ?? e.from ?? e.s));
    const t = byId.get(String(e.target ?? e.to ?? e.t));
    if (!s || !t || s === t) continue;
    const kind = String(e.kind || e.type || e.rel || 'related');
    const label = e.label || e.rel || (kinds[kind] && (kinds[kind].label || kinds[kind])) || kind;
    const k = s.id + '\u0000' + t.id + '\u0000' + kind;
    if (seen.has(k)) continue;
    seen.add(k);
    const style = styleFor(kind, typeof label === 'string' ? label : '');
    const L = { s, t, kind, label: typeof label === 'string' ? label : kind, style, sources: [].concat(e.sources || e.source || []).filter(Boolean) };
    links.push(L);
    s.links.push(L); t.links.push(L);
    s.deg++; t.deg++;
  }
  // type registry: order by frequency → stable shape/tint assignment
  const counts = new Map();
  for (const n of nodes) counts.set(n.type, (counts.get(n.type) || 0) + 1);
  const rank = (t) => { const i = TYPE_ORDER.indexOf(t); return i < 0 ? 99 : i; };
  const typeList = [...counts.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).map(([t, c], i) => {
    const meta = types[t] || TYPE_TR[t] || {};
    return { key: t, count: c, idx: i, shape: SHAPES[i % SHAPES.length], label: meta.label || meta.tr || meta.name || t, desc: meta.desc || meta.description || '' };
  });
  const typeOf = new Map(typeList.map((t) => [t.key, t]));
  for (const n of nodes) {
    n.t = typeOf.get(n.type);
    n.r = (n.type === 'source' ? 3.5 : 5) + Math.min(9, Math.sqrt(n.deg) * (n.type === 'source' ? 1.2 : 2.1));
    n.noEdge = isNoEdge(n);
    n.st = statusClass(n);
    n.search = fold([n.label, n.id, n.type, n.t.label, n.tags.join(' ')].join(' '));
  }
  // nodes refuted by a "refutes" link count as no-edge results too
  for (const L of links) if (L.style.key === 'refutes') L.t.refutedBy = (L.t.refutedBy || 0) + 1;
  const linkStyles = LINK_STYLES.map((st) => ({ ...st, count: links.filter((l) => l.style === st).length })).filter((st) => st.count);
  const sig = `L3:${nodes.length}:${links.length}:${raw.version || raw.built_at || raw.generated_at || ''}:${nodes.slice(0, 5).map((n) => n.id).join(',')}`;
  return { nodes, links, byId, typeList, linkStyles, sig, meta: raw.meta || {} };
}

function styleFor(kind, label) {
  const k = fold(kind + ' ' + label);
  const direct = LINK_STYLES.find((s) => fold(kind) === s.key);
  return direct || LINK_STYLES.find((s) => s.re.test(fold(kind))) || LINK_STYLES.find((s) => s.re.test(k));
}

function isNoEdge(n) {
  const v = fold([n.verdict, n.raw.verdict_label, n.raw.edge].filter((x) => x != null && typeof x !== 'object').join(' '));
  if (v && NO_EDGE_RE.test(v)) return true;
  if (n.raw.no_edge === true || n.raw.has_edge === false) return true;
  const st = fold(String(n.status || ''));
  return st === 'y' || st === 'refuted' || st === 'yanlislandi';
}

function statusClass(n) {
  const st = fold(String(n.status || n.verdict || ''));
  if (!st) return null;
  if (n.noEdge || /refut|^y$|yanlis|negativ|no.?edge/.test(st)) return 'refuted';
  if (/^t$|corrob|survive|hayatta|edge|pass|test edildi/.test(st)) return 'corroborated';
  if (/inconclus|kararsiz|mixed/.test(st)) return 'inconclusive';
  if (/^a$|open|acik|untested|pending/.test(st)) return 'open';
  if (/^m$|metaf/.test(st)) return 'meta';
  return null;
}

const STATUS_TR = { refuted: 'yanlışlandı · edge yok', corroborated: 'test edildi · hayatta', open: 'açık varsayım', inconclusive: 'kararsız', meta: 'metafizik' };

// ── DOM ─────────────────────────────────────────────────────────────────────
function skeleton() {
  return `
  <div class="atl">
    <header class="atl-bar">
      <div class="atl-title">
        <h1 class="atl-h1" data-autofocus tabindex="-1">Atlas</h1>
        <p class="atl-count psf-num" data-count>harita yükleniyor…</p>
      </div>
      <div class="atl-search" role="search">
        <label class="sr-only" for="atl-q">Haritada ara</label>
        <input id="atl-q" class="atl-q" type="search" placeholder="Kavram, iddia, rapor ara…" autocomplete="off" spellcheck="false"
               role="combobox" aria-expanded="false" aria-controls="atl-results" aria-autocomplete="list">
        <ul class="atl-results" id="atl-results" role="listbox" aria-label="Arama sonuçları" hidden></ul>
      </div>
      <button class="atl-noedge" type="button" aria-pressed="false" data-noedge>
        <span class="atl-noedge-mark" aria-hidden="true"></span>
        <span>Yalnız <b>edge’i olmayanlar</b></span>
        <span class="psf-num" data-noedge-n></span>
      </button>
      <button class="atl-more psf-btn is-quiet" type="button" aria-expanded="false" aria-controls="atl-filters" data-more>Süzgeç</button>
      <div class="atl-filters" id="atl-filters">
        <div class="atl-group" role="group" aria-label="Düğüm türleri" data-types></div>
        <div class="atl-group atl-links" role="group" aria-label="Bağ türleri" data-links></div>
      </div>
    </header>
    <div class="atl-body">
      <div class="atl-stage">
        <canvas class="atl-canvas" tabindex="0" role="application"
          aria-roledescription="graph haritası"
          aria-label="Atlas haritası. Ok tuşları komşu düğüme geçer, Enter ayrıntı açar, + ve − yakınlaştırır, 0 sığdırır, Esc seçimi kaldırır."></canvas>
        <div class="atl-zoom" role="group" aria-label="Yakınlaştırma">
          <button type="button" data-zoom="in" aria-label="Yakınlaştır">+</button>
          <button type="button" data-zoom="out" aria-label="Uzaklaştır">−</button>
          <button type="button" data-zoom="fit" aria-label="Haritayı sığdır">⤢</button>
        </div>
        <p class="atl-hint psf-label" data-hint>dokun: seç · sürükle: kaydır · iki parmak: yakınlaş</p>
        <p class="sr-only" aria-live="polite" data-live></p>
      </div>
      <aside class="atl-pane" aria-label="Düğüm ayrıntısı" data-pane hidden></aside>
    </div>
  </div>`;
}

function createState(root, ctx, G) {
  const $ = (s) => root.querySelector(s);
  const canvas = $('.atl-canvas');
  const S = {
    root, ctx, G, canvas, g2: canvas.getContext('2d'),
    el: { q: $('#atl-q'), results: $('#atl-results'), pane: $('[data-pane]'), count: $('[data-count]'), types: $('[data-types]'),
      links: $('[data-links]'), noedge: $('[data-noedge]'), live: $('[data-live]'), hint: $('[data-hint]'), more: $('[data-more]'), filters: $('#atl-filters') },
    view: { x: 0, y: 0, k: 1 }, W: 0, H: 0, dpr: 1,
    hiddenTypes: new Set(ctx.store.get('atlas.hiddenTypes', [])),
    hiddenLinks: new Set(ctx.store.get('atlas.hiddenLinks', [])),
    noEdgeOnly: !!ctx.store.get('atlas.noEdgeOnly', false),
    selected: null, focus: null, hover: null, query: '', matches: null,
    alpha: 0, raf: 0, dirty: true, colors: {}, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    fitted: false,
  };
  S.noEdgeCount = G.nodes.filter((n) => n.noEdge || n.refutedBy).length;
  return S;
}

// ── layout: hand-written force simulation ───────────────────────────────────
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

function layoutStart(S) {
  const { G } = S;
  const cached = S.ctx.store.get('atlas.layout', null);
  S.aspect = aspectOf(S);
  if (cached && cached.sig === G.sig + aspectBucket(S) && cached.pos) {
    let hit = 0;
    for (const n of G.nodes) { const p = cached.pos[n.id]; if (p) { n.x = p[0]; n.y = p[1]; hit++; } }
    if (hit === G.nodes.length) { S.alpha = 0; resize(S); fit(S, false); kick(S); return; }
  }
  seed(S);
  S.alpha = 1;
  resize(S);
  fit(S, false);
  kick(S);
}

function aspectOf(S) {
  const r = S.canvas.getBoundingClientRect();
  return r.width && r.height ? Math.min(2.2, Math.max(0.55, r.width / r.height)) : 1.4;
}

function seed(S) {
  S.aspect = aspectOf(S);
  // types start on their own sector so clusters form fast and the map reads by type
  const T = S.G.typeList.length || 1;
  const R = 26 * Math.sqrt(S.G.nodes.length);
  const sa = Math.sqrt(S.aspect);
  const homes = S.G.typeList.map((t) => ({ x: Math.cos((t.idx / T) * Math.PI * 2) * R * 0.6 * sa, y: Math.sin((t.idx / T) * Math.PI * 2) * R * 0.6 / sa }));
  S.aligned = 0;
  for (const n of S.G.nodes) {
    const h = hash(n.id);
    const a = (n.t.idx / T) * Math.PI * 2 + ((h % 1000) / 1000 - 0.5) * (Math.PI * 1.6 / T);
    const d = R * (0.35 + ((h >>> 10) % 1000) / 1600);
    n.x = Math.cos(a) * d; n.y = Math.sin(a) * d; n.vx = n.vy = 0;
    n.home = homes[n.t.idx];
  }
}

const aspectBucket = (S) => (S.aspect >= 1.15 ? ':wide' : S.aspect <= 0.85 ? ':tall' : ':sq');

function relayout(S) { seed(S); S.alpha = 1; S.fitted = false; kick(S); }

function tick(S) {
  // d3-force semantics, hand-written: many-body (all pairs, n ≤ ~400 → ≤80k pairs/tick, sliced across frames),
  // link springs with degree-weighted strength, weak pull to the type's home, collision.
  const { nodes, links } = S.G;
  const a = S.alpha, N = nodes.length;
  const CHARGE = -70, DMAX2 = 420 * 420;
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    for (let j = i + 1; j < N; j++) {
      const m = nodes[j];
      let x = m.x - n.x, y = m.y - n.y, l = x * x + y * y;
      if (l > DMAX2) continue;
      if (l < 1) { x = ((hash(n.id + m.id) % 11) - 5) * 0.1 || 0.1; y = ((hash(m.id + n.id) % 11) - 5) * 0.1 || 0.1; l = x * x + y * y; }
      const w = (CHARGE * a) / l;
      const wn = w * (1 + Math.sqrt(m.deg) * 0.25), wm = w * (1 + Math.sqrt(n.deg) * 0.25);
      n.vx += x * wn; n.vy += y * wn;
      m.vx -= x * wm; m.vy -= y * wm;
    }
  }
  for (const L of links) {
    const s = L.s, t = L.t;
    let x = t.x + t.vx - s.x - s.vx, y = t.y + t.vy - s.y - s.vy;
    const d = Math.sqrt(x * x + y * y) || 1;
    const want = 34 + (s.r + t.r) * 1.4 + (s.type !== t.type ? 14 : 0);
    const k = ((d - want) / d) * a / Math.min(s.deg, t.deg);
    x *= k; y *= k;
    const b = s.deg / (s.deg + t.deg);
    t.vx -= x * b; t.vy -= y * b;
    s.vx += x * (1 - b); s.vy += y * (1 - b);
  }
  // anisotropic pull: the settled map takes the canvas's aspect instead of a tall/narrow blob
  const asp = S.aspect || 1, fx = 0.012 / asp, fy = 0.012 * asp;
  for (const n of nodes) {
    const hx = n.home ? n.home.x : 0, hy = n.home ? n.home.y : 0;
    n.vx += (hx - n.x) * fx * a; n.vy += (hy - n.y) * fy * a;
  }
  for (const n of nodes) {
    if (n.pinned) { n.vx = n.vy = 0; continue; }
    n.vx *= 0.6; n.vy *= 0.6;
    n.x += n.vx; n.y += n.vy;
  }
  // collision (positions directly; keeps shapes + ring from overlapping)
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    for (let j = i + 1; j < N; j++) {
      const m = nodes[j];
      const x = m.x - n.x, y = m.y - n.y, min = n.r + m.r + 7;
      if (Math.abs(x) > min || Math.abs(y) > min) continue;
      const d = Math.sqrt(x * x + y * y) || 0.01;
      if (d >= min) continue;
      const push = ((min - d) / d) * 0.5;
      if (!n.pinned) { n.x -= x * push; n.y -= y * push; }
      if (!m.pinned) { m.x += x * push; m.y += y * push; }
    }
  }
  S.alpha = a * (1 - 0.0228);
}

// rotate the whole layout so its principal axis lies along the canvas's long side (PCA, 2×2)
function alignAxis(S) {
  const ns = S.G.nodes; if (ns.length < 3) return;
  let mx = 0, my = 0; for (const n of ns) { mx += n.x; my += n.y; } mx /= ns.length; my /= ns.length;
  let cxx = 0, cyy = 0, cxy = 0; for (const n of ns) { const x = n.x - mx, y = n.y - my; cxx += x * x; cyy += y * y; cxy += x * y; }
  let th = 0.5 * Math.atan2(2 * cxy, cxx - cyy);           // major axis angle
  if ((S.aspect || 1) < 1) th -= Math.PI / 2;              // tall canvas: major axis vertical
  if (Math.abs(th) < 0.05) return;
  const c = Math.cos(-th), si = Math.sin(-th);
  const rot = (p) => { const x = p.x - mx, y = p.y - my; p.x = x * c - y * si; p.y = x * si + y * c; };
  for (const n of ns) {
    rot(n);
    const vx = n.vx, vy = n.vy; n.vx = vx * c - vy * si; n.vy = vx * si + vy * c;
  }
  // homes are shared per type: rotate each distinct home once
  const seen = new Set(); for (const n of ns) if (n.home && !seen.has(n.home)) { seen.add(n.home); rot(n.home); }
}

function kick(S) { S.dirty = true; if (!S.raf && !S.inFrame) S.raf = requestAnimationFrame(() => frame(S)); }

function frame(S) {
  // exactly one rAF chain: kick() during a frame only marks dirty; the frame reschedules itself once
  S.raf = 0;
  if (!S.canvas.isConnected) return;
  S.inFrame = true;
  if (S.alpha > 0.004) {
    const t0 = performance.now();
    // reduced motion: settle in bigger invisible batches, fewer intermediate draws
    const budget = S.reduced ? 40 : 12;
    let i = 0;
    while (S.alpha > 0.004 && (performance.now() - t0 < budget || i < 1)) {
      tick(S); i++;
      if ((S.aligned === 0 && S.alpha < 0.3) || (S.aligned === 1 && S.alpha < 0.05)) { alignAxis(S); S.aligned++; S.fitted = false; }
    }
    if (!S.fitted || !S.userMoved) fit(S, false);
    S.dirty = true;
    if (S.alpha <= 0.004) settle(S);
  }
  if (S.anim) {
    const p = Math.min(1, (performance.now() - S.anim.t0) / S.anim.dur);
    const e = 1 - Math.pow(1 - p, 3);
    S.view.x = S.anim.from.x + (S.anim.to.x - S.anim.from.x) * e;
    S.view.y = S.anim.from.y + (S.anim.to.y - S.anim.from.y) * e;
    S.view.k = S.anim.from.k + (S.anim.to.k - S.anim.from.k) * e;
    if (p >= 1) S.anim = null;
    S.dirty = true;
  }
  // while the layout is still moving, draw at most ~8×/s (cheap pass); interaction draws every frame
  const now = performance.now();
  const simulating = S.alpha > 0.004 && !S.anim;
  if (S.dirty && !(S.reduced && simulating) && (!simulating || now - (S.lastDraw || 0) > 120)) { draw(S, simulating); S.dirty = false; S.lastDraw = now; }
  S.inFrame = false;
  if (S.alpha > 0.004 || S.anim) S.raf = requestAnimationFrame(() => frame(S));
}

function settle(S) {
  S.alpha = 0;
  const pos = {};
  for (const n of S.G.nodes) pos[n.id] = [Math.round(n.x * 10) / 10, Math.round(n.y * 10) / 10];
  S.ctx.store.set('atlas.layout', { sig: S.G.sig + aspectBucket(S), pos });
  if (!S.fitted || !S.selected) fit(S, false);
}

// ── view transform ──────────────────────────────────────────────────────────
function resize(S) {
  const r = S.canvas.getBoundingClientRect();
  // big graphs on dense phone screens: 1.5× backing store keeps every frame cheap and still crisp
  S.dpr = Math.min(S.G.nodes.length > 250 ? 1.5 : 2, window.devicePixelRatio || 1);
  S.W = Math.max(1, r.width); S.H = Math.max(1, r.height);
  S.canvas.width = Math.round(S.W * S.dpr); S.canvas.height = Math.round(S.H * S.dpr);
  S.dirty = true;
}

function visibleNodes(S) { return S.G.nodes.filter((n) => isVisible(S, n)); }

function isVisible(S, n) {
  if (S.hiddenTypes.has(n.type)) return false;
  if (S.noEdgeOnly && !(n.noEdge || n.refutedBy || noEdgeNeighbour(n))) return false;
  return true;
}
// in "no edge" mode keep the refuting/refuted counterpart visible so the claim keeps its context
function noEdgeNeighbour(n) {
  for (const L of n.links) {
    const o = L.s === n ? L.t : L.s;
    if (L.style.key === 'refutes' || ((o.noEdge || o.refutedBy) && L.style.key === 'tests')) return true;
  }
  return false;
}

function bounds(nodes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { x0 = Math.min(x0, n.x - n.r); y0 = Math.min(y0, n.y - n.r); x1 = Math.max(x1, n.x + n.r); y1 = Math.max(y1, n.y + n.r); }
  return isFinite(x0) ? { x0, y0, x1, y1 } : { x0: -100, y0: -100, x1: 100, y1: 100 };
}

function targetFor(S, nodes, pad = 36) {
  const b = bounds(nodes);
  const w = b.x1 - b.x0 || 1, h = b.y1 - b.y0 || 1;
  // labels hang to the right of nodes: reserve room for them on that side
  const padR = Math.min(210, S.W * 0.17) + pad, padL = pad;
  const k = Math.min(2.4, Math.max(0.15, Math.min((S.W - padL - padR) / w, (S.H - pad * 2) / h)));
  return { k, x: padL + (S.W - padL - padR) / 2 - ((b.x0 + b.x1) / 2) * k, y: S.H / 2 - ((b.y0 + b.y1) / 2) * k };
}

function animateTo(S, to, animate) {
  if (!animate || S.reduced) { S.view = { ...to }; S.anim = null; kick(S); return; }
  S.anim = { from: { ...S.view }, to, t0: performance.now(), dur: 380 };
  kick(S);
}

function fit(S, animate) {
  const vis = visibleNodes(S);
  if (!vis.length) return;
  S.fitted = true;
  animateTo(S, targetFor(S, vis), animate);
}

function centreOn(S, n) {
  S.userMoved = true;
  const k = Math.max(S.view.k, 1.1);
  const paneW = paneCovers(S);
  animateTo(S, { k, x: (S.W - paneW.x) / 2 - n.x * k, y: (S.H - paneW.y) / 2 - n.y * k }, true);
}
function paneCovers(S) {
  // on phones the pane is a bottom sheet over the canvas: aim above it
  const p = S.el.pane;
  if (p.hidden) return { x: 0, y: 0 };
  const pr = p.getBoundingClientRect(), cr = S.canvas.getBoundingClientRect();
  return pr.top > cr.top + 40 ? { x: 0, y: Math.max(0, cr.bottom - pr.top) } : { x: 0, y: 0 };
}

function zoomAt(S, f, px, py) {
  S.userMoved = true;
  const k = Math.min(5, Math.max(0.12, S.view.k * f));
  const r = k / S.view.k;
  S.view.x = px - (px - S.view.x) * r;
  S.view.y = py - (py - S.view.y) * r;
  S.view.k = k; S.anim = null;
  kick(S);
}

const toWorld = (S, px, py) => ({ x: (px - S.view.x) / S.view.k, y: (py - S.view.y) / S.view.k });

function pick(S, px, py, slop = 10) {
  const p = toWorld(S, px, py);
  let best = null, bd = Infinity;
  for (const n of S.G.nodes) {
    if (!isVisible(S, n)) continue;
    const dx = n.x - p.x, dy = n.y - p.y, d = Math.sqrt(dx * dx + dy * dy);
    const lim = n.r + slop / S.view.k;
    if (d < lim && d < bd) { bd = d; best = n; }
  }
  return best;
}

// ── drawing ─────────────────────────────────────────────────────────────────
function readColors(S) {
  // resolve through a probe inside the view root so view-scoped vars (--atl-type-*) resolve too
  let probe = S.root.querySelector('.atl-probe');
  if (!probe) { probe = document.createElement('span'); probe.className = 'atl-probe'; probe.hidden = true; S.root.append(probe); }
  const c = (v) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
  S.colors = {
    paper: c('--paper'), ink: c('--ink'), ink2: c('--ink-2'), ink3: c('--ink-3'), rule: c('--rule'), rule2: c('--rule-2'),
    accent: c('--accent'), bull: c('--bull'), bear: c('--bear'), bearWash: c('--bear-wash'), accentWash: c('--accent-wash'),
    type: S.G.typeList.map((t) => c(`--atl-type-${t.idx % 8}`)),
    link: Object.fromEntries(LINK_STYLES.map((s) => [s.key, c(s.tok)])),
    font: getComputedStyle(S.root).getPropertyValue('--font-text').trim() || 'sans-serif',
  };
}

function shapePath(p, shape, x, y, r) {
  switch (shape) {
    case 'square': { const s = r * 0.86; p.rect(x - s, y - s, s * 2, s * 2); break; }
    case 'diamond': p.moveTo(x, y - r * 1.15); p.lineTo(x + r * 1.15, y); p.lineTo(x, y + r * 1.15); p.lineTo(x - r * 1.15, y); p.closePath(); break;
    case 'triangle': p.moveTo(x, y - r * 1.2); p.lineTo(x + r * 1.1, y + r * 0.8); p.lineTo(x - r * 1.1, y + r * 0.8); p.closePath(); break;
    case 'tri-down': p.moveTo(x, y + r * 1.2); p.lineTo(x + r * 1.1, y - r * 0.8); p.lineTo(x - r * 1.1, y - r * 0.8); p.closePath(); break;
    case 'hexagon': case 'pentagon': case 'star': {
      const k = shape === 'hexagon' ? 6 : 5, star = shape === 'star';
      const m = star ? k * 2 : k;
      for (let i = 0; i < m; i++) {
        const a = -Math.PI / 2 + (i / m) * Math.PI * 2, rr = star && i % 2 ? r * 0.5 : r * 1.08;
        i ? p.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : p.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      p.closePath(); break;
    }
    default: p.moveTo(x + r, y); p.arc(x, y, r, 0, Math.PI * 2);
  }
}

function focusSet(S) {
  const sel = S.selected;
  if (!sel) return null;
  const set = new Set([sel]);
  for (const L of sel.links) if (!S.hiddenLinks.has(L.style.key)) { set.add(L.s); set.add(L.t); }
  return set;
}

function draw(S, cheap = false) {
  if (!S.colors.ink) readColors(S);
  const { g2: g, view: v, colors: C } = S;
  g.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  g.clearRect(0, 0, S.W, S.H);
  g.setTransform(S.dpr * v.k, 0, 0, S.dpr * v.k, S.dpr * v.x, S.dpr * v.y);
  const near = focusSet(S);
  const matches = S.matches;
  const dimmed = (n) => (near ? !near.has(n) : matches ? !matches.has(n) : false);

  // links, batched by style × emphasis
  const batches = new Map();
  for (const L of S.G.links) {
    if (S.hiddenLinks.has(L.style.key) || !isVisible(S, L.s) || !isVisible(S, L.t)) continue;
    const em = near ? (near.has(L.s) && near.has(L.t) && (L.s === S.selected || L.t === S.selected)) : !(matches && (!matches.has(L.s) && !matches.has(L.t)));
    const key = L.style.key + (em ? '' : ':dim');
    let b = batches.get(key); if (!b) batches.set(key, (b = { st: L.style, em, list: [] })); b.list.push(L);
  }
  // draw dim first, refutes last (on top)
  const order = [...batches.values()].sort((a, b) => (a.em - b.em) || ((a.st.key === 'refutes') - (b.st.key === 'refutes')));
  for (const b of order) {
    const st = b.st, p = new Path2D(), heads = new Path2D();
    for (const L of b.list) {
      const { s, t } = L;
      const dx = t.x - s.x, dy = t.y - s.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
      const ex = t.x - ux * (t.r + 2), ey = t.y - uy * (t.r + 2);
      p.moveTo(s.x + ux * s.r, s.y + uy * s.r); p.lineTo(ex, ey);
      if (!b.em && v.k < 0.6) continue;
      if (st.end === 'arrow') {
        const a = 5 / Math.max(0.6, v.k) ** 0.3;
        heads.moveTo(ex, ey); heads.lineTo(ex - ux * a * 1.6 - uy * a * 0.7, ey - uy * a * 1.6 + ux * a * 0.7);
        heads.lineTo(ex - ux * a * 1.6 + uy * a * 0.7, ey - uy * a * 1.6 - ux * a * 0.7); heads.closePath();
      } else if (st.end === 'bar') {
        // ⊣ : the falsification bar, perpendicular to the line at the refuted node
        const a = 6;
        heads.moveTo(ex - uy * a, ey + ux * a); heads.lineTo(ex + uy * a, ey - ux * a);
      }
    }
    const col = C.link[st.key];
    g.globalAlpha = b.em ? (st.key === 'refutes' ? 0.95 : st.key === 'struct' ? 0.7 : 0.6) : 0.12;
    g.strokeStyle = col;
    g.lineWidth = (st.w * (b.em && near ? 1.5 : 1)) / Math.max(0.7, Math.sqrt(v.k));
    g.setLineDash(cheap ? [] : st.dash.map((x) => x / Math.max(0.7, Math.sqrt(v.k))));
    g.stroke(p);
    g.setLineDash([]);
    if (st.end === 'arrow') { g.fillStyle = col; g.fill(heads); }
    else if (st.end === 'bar') { g.lineWidth = (st.w + 0.8) / Math.max(0.7, Math.sqrt(v.k)); g.stroke(heads); }
  }
  g.globalAlpha = 1;

  // nodes, batched by type × dim
  const vis = S.G.nodes.filter((n) => isVisible(S, n));
  const nb = new Map();
  for (const n of vis) {
    const key = n.t.idx + (dimmed(n) ? ':d' : '');
    let b = nb.get(key); if (!b) nb.set(key, (b = { t: n.t, dim: dimmed(n), list: [] })); b.list.push(n);
  }
  g.lineWidth = 1.2 / Math.sqrt(v.k);
  for (const b of [...nb.values()].sort((a, c) => c.dim - a.dim)) {
    const p = new Path2D();
    for (const n of b.list) shapePath(p, b.t.shape, n.x, n.y, n.r);
    g.globalAlpha = b.dim ? 0.18 : 1;
    g.fillStyle = C.type[b.t.idx] || C.ink2; g.fill(p);
    g.strokeStyle = C.paper; g.stroke(p);
  }
  if (cheap) { g.globalAlpha = 1; return; }
  // epistemic status rings (the theme: what survived, what died)
  const RING = ['open', 'corroborated', 'refuted', 'inconclusive', 'meta'];
  const rings = {}, ringsDim = {};
  for (const k of RING) { rings[k] = new Path2D(); ringsDim[k] = new Path2D(); }
  const strikes = new Path2D();
  for (const n of vis) {
    const cls = n.st;
    if (!rings[cls]) continue;
    const tgt = dimmed(n) ? ringsDim : rings;
    tgt[cls].moveTo(n.x + n.r + 3, n.y); tgt[cls].arc(n.x, n.y, n.r + 3, 0, Math.PI * 2);
    if (cls === 'refuted' && !dimmed(n)) { strikes.moveTo(n.x - n.r - 3, n.y + n.r + 3); strikes.lineTo(n.x + n.r + 3, n.y - n.r - 3); }
  }
  for (const [cls, col, dash] of [['meta', C.ink3, [2, 2]], ['inconclusive', C.ink2, [4, 2]], ['open', C.accent, []], ['corroborated', C.bull, []], ['refuted', C.bear, []]]) {
    g.strokeStyle = col;
    g.setLineDash(dash.map((x) => x / Math.sqrt(v.k)));
    g.lineWidth = (cls === 'refuted' ? 2.2 : 1.6) / Math.sqrt(v.k);
    g.globalAlpha = 0.18; g.stroke(ringsDim[cls]);
    g.globalAlpha = 1; g.stroke(rings[cls]);
  }
  g.setLineDash([]);
  g.strokeStyle = C.bear; g.lineWidth = 1.8 / Math.sqrt(v.k); g.stroke(strikes);

  // selection / keyboard focus / hover
  const mark = (n, col, w, gap) => { if (!n || !isVisible(S, n)) return; g.beginPath(); g.arc(n.x, n.y, n.r + gap / Math.sqrt(v.k), 0, Math.PI * 2); g.strokeStyle = col; g.lineWidth = w / Math.sqrt(v.k); g.stroke(); };
  mark(S.hover, C.ink3, 1.5, 7);
  mark(S.selected, C.ink, 2.2, 7);
  if (S.focus && document.activeElement === S.canvas) { g.setLineDash([3 / v.k, 3 / v.k]); mark(S.focus, C.accent, 2.4, 11); g.setLineDash([]); }

  // labels (level of detail): selected+neighbours, matches, hubs, all when zoomed in
  g.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  const fs = 12;
  g.font = `500 ${fs}px ${C.font}`;
  g.textBaseline = 'middle';
  const hubCut = v.k > 1.5 ? 0 : v.k > 0.9 ? 4 : v.k > 0.55 ? 7 : 12;
  const placed = [];
  const want = vis.filter((n) => n === S.selected || n === S.focus || n === S.hover || (near && near.has(n)) || (matches && matches.has(n)) || (!near && !matches && n.deg >= hubCut))
    .sort((a, b) => (b === S.selected) - (a === S.selected) || (b === S.focus) - (a === S.focus) || b.deg - a.deg);
  for (const n of want.slice(0, 160)) {
    const sx = n.x * v.k + v.x, sy = n.y * v.k + v.y;
    if (sx < -100 || sy < -20 || sx > S.W + 100 || sy > S.H + 20) continue;
    const text = n.label.length > 34 ? n.label.slice(0, 32) + '…' : n.label;
    const w = g.measureText(text).width;
    const x = sx + n.r * v.k + 6, y = sy;
    const box = { x0: x - 2, y0: y - fs / 2 - 2, x1: x + w + 2, y1: y + fs / 2 + 2 };
    const prime = n === S.selected || n === S.focus || n === S.hover;
    if (!prime && placed.some((b) => !(box.x1 < b.x0 || box.x0 > b.x1 || box.y1 < b.y0 || box.y0 > b.y1))) continue;
    placed.push(box);
    g.globalAlpha = 0.86; g.fillStyle = C.paper; g.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    g.globalAlpha = 1; g.fillStyle = prime ? C.ink : (dimmed(n) ? C.ink3 : C.ink2);
    g.fillText(text, x, y);
  }
}

// ── interaction ─────────────────────────────────────────────────────────────
function wire(S) {
  const { canvas, el, ctx } = S;
  const sig = { signal: ctx.signal };
  renderFilters(S);
  updateCount(S);

  S.ro = new ResizeObserver(() => { resize(S); if (!S.selected) fit(S, false); else kick(S); });
  S.ro.observe(canvas);
  ctx.onTheme(() => { S.colors = {}; kick(S); });

  // pointer: tap select · drag pan · drag node · pinch zoom
  const pts = new Map();
  let drag = null, pinch = null, moved = 0;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    moved = 0;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: S.view.k, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, vx: S.view.x, vy: S.view.y };
      drag = null; return;
    }
    const n = pick(S, e.offsetX, e.offsetY, e.pointerType === 'touch' ? 18 : 8);
    drag = { n, x: e.offsetX, y: e.offsetY, vx: S.view.x, vy: S.view.y };
    S.anim = null;
  }, sig);
  canvas.addEventListener('pointermove', (e) => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const k = Math.min(5, Math.max(0.12, pinch.k * d / pinch.d));
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      S.view.k = k;
      S.view.x = cx - (pinch.cx - pinch.vx) * (k / pinch.k);
      S.view.y = cy - (pinch.cy - pinch.vy) * (k / pinch.k);
      moved = 99; kick(S); return;
    }
    if (drag) {
      const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      moved = Math.max(moved, Math.hypot(dx, dy));
      if (moved < 4) return;
      if (drag.n) {
        const p = toWorld(S, e.offsetX, e.offsetY);
        drag.n.x = p.x; drag.n.y = p.y; drag.n.pinned = true;
        if (S.alpha < 0.08) S.alpha = 0.08;
      } else { S.view.x = drag.vx + dx; S.view.y = drag.vy + dy; S.userMoved = true; }
      kick(S); return;
    }
    if (e.pointerType === 'mouse') {
      const n = pick(S, e.offsetX, e.offsetY, 6);
      if (n !== S.hover) { S.hover = n; canvas.style.cursor = n ? 'pointer' : 'grab'; kick(S); }
    }
  }, sig);
  const up = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (drag && moved < 6 && e.type === 'pointerup') {
      select(S, drag.n, { centre: false });
      S.el.hint.hidden = true;
    }
    if (drag?.n) drag.n.pinned = false;
    drag = null;
  };
  canvas.addEventListener('pointerup', up, sig);
  canvas.addEventListener('pointercancel', up, sig);
  canvas.addEventListener('pointerleave', () => { if (S.hover) { S.hover = null; kick(S); } }, sig);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(S, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.offsetX, e.offsetY); }, { passive: false, signal: ctx.signal });

  // keyboard on the canvas
  canvas.addEventListener('focus', () => { if (!S.focus) S.focus = S.selected || hubNode(S); announce(S, S.focus); kick(S); }, sig);
  canvas.addEventListener('blur', () => kick(S), sig);
  canvas.addEventListener('keydown', (e) => {
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (dir) { e.preventDefault(); moveFocus(S, dir); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (S.focus) select(S, S.focus, { centre: true }); return; }
    if (e.key === 'Escape' && S.selected) { e.stopPropagation(); select(S, null); return; }
    if (e.key === '+' || e.key === '=') { zoomAt(S, 1.25, S.W / 2, S.H / 2); return; }
    if (e.key === '-' || e.key === '_') { zoomAt(S, 0.8, S.W / 2, S.H / 2); return; }
    if (e.key === '0') { fit(S, true); return; }
    if (e.key === 'Tab' && !e.shiftKey && S.selected && !el.pane.hidden) { e.preventDefault(); el.pane.querySelector('button, a')?.focus(); }
  }, sig);

  S.root.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => {
    const z = b.dataset.zoom;
    if (z === 'fit') fit(S, true); else zoomAt(S, z === 'in' ? 1.3 : 1 / 1.3, S.W / 2, S.H / 2);
  }, sig));

  // search
  let active = -1;
  const renderResults = () => {
    const q = el.q.value.trim();
    S.query = q;
    if (!q) { S.matches = null; el.results.hidden = true; el.q.setAttribute('aria-expanded', 'false'); kick(S); return; }
    const scored = [];
    for (const n of S.G.nodes) { const s = score(q, n.label + ' ' + n.id + ' ' + n.t.label); if (s >= 0) scored.push([s + n.deg * 0.5, n]); }
    scored.sort((a, b) => b[0] - a[0]);
    S.matches = new Set(scored.map((x) => x[1]));
    active = scored.length ? 0 : -1;
    el.results.innerHTML = scored.length
      ? scored.slice(0, 12).map(([, n], i) => `<li role="option" id="atl-r${i}" data-id="${esc(n.id)}" aria-selected="${i === active}">
          <span class="atl-r-shape" data-shape="${n.t.shape}" style="--c: var(--atl-type-${n.t.idx % 8})" aria-hidden="true"></span>
          <span class="atl-r-label">${esc(n.label)}</span><span class="atl-r-type psf-label">${esc(n.t.label)}${!isVisible(S, n) ? ' · gizli' : ''}</span></li>`).join('')
        + (scored.length > 12 ? `<li class="atl-r-more psf-label" aria-disabled="true">+${scored.length - 12} eşleşme haritada vurgulu</li>` : '')
      : `<li class="atl-r-more" aria-disabled="true">Eşleşme yok. Haritada olmayan bir şey uydurulmaz.</li>`;
    el.results.hidden = false;
    el.q.setAttribute('aria-expanded', 'true');
    el.q.setAttribute('aria-activedescendant', active >= 0 ? 'atl-r0' : '');
    kick(S);
  };
  const setActive = (i) => {
    const opts = [...el.results.querySelectorAll('[role=option]')];
    if (!opts.length) return;
    active = (i + opts.length) % opts.length;
    opts.forEach((o, j) => o.setAttribute('aria-selected', String(j === active)));
    el.q.setAttribute('aria-activedescendant', opts[active].id);
  };
  const choose = (id) => {
    const n = S.G.byId.get(id); if (!n) return;
    if (!isVisible(S, n)) { S.hiddenTypes.delete(n.type); S.noEdgeOnly = S.noEdgeOnly && (n.noEdge || n.refutedBy); persistFilters(S); renderFilters(S); }
    el.results.hidden = true; el.q.setAttribute('aria-expanded', 'false');
    select(S, n, { centre: true });
  };
  el.q.addEventListener('input', renderResults, sig);
  el.q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter') { const o = el.results.querySelectorAll('[role=option]')[active]; if (o) { e.preventDefault(); choose(o.dataset.id); } }
    else if (e.key === 'Escape') { if (el.q.value) { e.stopPropagation(); el.q.value = ''; renderResults(); } }
  }, sig);
  el.results.addEventListener('pointerdown', (e) => { const o = e.target.closest('[role=option]'); if (o) { e.preventDefault(); choose(o.dataset.id); } }, sig);
  el.q.addEventListener('blur', () => setTimeout(() => { el.results.hidden = true; el.q.setAttribute('aria-expanded', 'false'); }, 120), sig);
  el.q.addEventListener('focus', () => { if (el.q.value.trim()) renderResults(); }, sig);

  // filters
  el.noedge.addEventListener('click', () => toggleNoEdge(S), sig);
  el.more.addEventListener('click', () => {
    const open = el.more.getAttribute('aria-expanded') !== 'true';
    el.more.setAttribute('aria-expanded', String(open));
    el.filters.classList.toggle('is-open', open);
    requestAnimationFrame(() => resize(S));
  }, sig);
  el.types.addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]'); if (!b) return;
    const t = b.dataset.type;
    if (e.altKey || e.shiftKey) { // solo
      const solo = S.hiddenTypes.size === S.G.typeList.length - 1 && !S.hiddenTypes.has(t);
      S.hiddenTypes = new Set(solo ? [] : S.G.typeList.map((x) => x.key).filter((k) => k !== t));
    } else S.hiddenTypes.has(t) ? S.hiddenTypes.delete(t) : S.hiddenTypes.add(t);
    if (S.selected && !isVisible(S, S.selected)) select(S, null);
    persistFilters(S); renderFilters(S); updateCount(S); fit(S, true);
  }, sig);
  el.links.addEventListener('click', (e) => {
    const b = e.target.closest('[data-link]'); if (!b) return;
    const k = b.dataset.link;
    S.hiddenLinks.has(k) ? S.hiddenLinks.delete(k) : S.hiddenLinks.add(k);
    persistFilters(S); renderFilters(S); kick(S);
  }, sig);

  // detail pane (event delegation)
  el.pane.addEventListener('click', (e) => {
    const nb = e.target.closest('[data-goto]');
    if (nb) { select(S, S.G.byId.get(nb.dataset.goto), { centre: true }); el.pane.querySelector('h2')?.focus({ preventScroll: true }); return; }
    const c = e.target.closest('[data-cite]');
    if (c) { S.ctx.cite(citeArg(S, c.dataset.cite)); return; }
    if (e.target.closest('[data-close]')) { select(S, null); canvas.focus({ preventScroll: true }); }
  }, sig);
  el.pane.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); select(S, null); canvas.focus({ preventScroll: true }); } }, sig);
}

function persistFilters(S) {
  S.ctx.store.set('atlas.hiddenTypes', [...S.hiddenTypes]);
  S.ctx.store.set('atlas.hiddenLinks', [...S.hiddenLinks]);
  S.ctx.store.set('atlas.noEdgeOnly', S.noEdgeOnly);
}

function toggleNoEdge(S) {
  S.noEdgeOnly = !S.noEdgeOnly;
  if (S.selected && !isVisible(S, S.selected)) select(S, null);
  persistFilters(S); renderFilters(S); updateCount(S); fit(S, true);
}

function renderFilters(S) {
  const { el, G } = S;
  el.noedge.setAttribute('aria-pressed', String(S.noEdgeOnly));
  el.noedge.querySelector('[data-noedge-n]').textContent = S.noEdgeCount;
  el.noedge.disabled = !S.noEdgeCount;
  el.types.innerHTML = `<span class="psf-label atl-group-h">tür</span>` + G.typeList.map((t) => `
    <button type="button" class="atl-chip" data-type="${esc(t.key)}" aria-pressed="${!S.hiddenTypes.has(t.key)}" title="${esc(t.desc || t.label)} — Shift+tık: yalnız bu">
      <span class="atl-shape" data-shape="${t.shape}" style="--c: var(--atl-type-${t.idx % 8})" aria-hidden="true"></span>
      <span>${esc(t.label)}</span><span class="psf-num">${t.count}</span>
    </button>`).join('');
  el.links.innerHTML = `<span class="psf-label atl-group-h">bağ</span>` + G.linkStyles.map((st) => `
    <button type="button" class="atl-chip atl-chip-link" data-link="${st.key}" aria-pressed="${!S.hiddenLinks.has(st.key)}">
      <svg class="atl-linkglyph" viewBox="0 0 28 10" aria-hidden="true" data-k="${st.key}">
        <line x1="1" y1="5" x2="${st.end === 'none' ? 27 : 23}" y2="5" stroke-dasharray="${st.dash.join(' ')}"/>
        ${st.end === 'arrow' ? '<path d="M27 5 L21 1.5 L21 8.5 Z"/>' : st.end === 'bar' ? '<line x1="25" y1="0.5" x2="25" y2="9.5" class="bar"/>' : ''}
      </svg>
      <span>${esc(st.tr)}</span><span class="psf-num">${st.count}</span>
    </button>`).join('');
}

function updateCount(S) {
  const vis = visibleNodes(S).length, all = S.G.nodes.length;
  S.el.count.textContent = `${vis === all ? all : `${vis} / ${all}`} düğüm · ${S.G.links.length} bağ${S.noEdgeOnly ? ' · edge yok süzgeci' : ''}`;
}

function hubNode(S) { return visibleNodes(S).sort((a, b) => b.deg - a.deg)[0] || null; }

function moveFocus(S, [dx, dy]) {
  const from = S.focus || S.selected || hubNode(S);
  if (!from) return;
  // prefer neighbours in the pressed direction; fall back to any visible node in that half-plane
  const score = (n) => {
    const x = n.x - from.x, y = n.y - from.y, d = Math.hypot(x, y) || 1;
    const along = (x * dx + y * dy) / d;
    if (along < 0.3) return Infinity;
    return d * (2 - along);
  };
  const nbrs = from.links.map((L) => (L.s === from ? L.t : L.s)).filter((n) => isVisible(S, n));
  let best = null, bs = Infinity;
  for (const n of nbrs) { const s = score(n) * 0.6; if (s < bs) { bs = s; best = n; } }
  for (const n of visibleNodes(S)) { if (n === from) continue; const s = score(n); if (s < bs) { bs = s; best = n; } }
  if (!best) return;
  S.focus = best;
  const sx = best.x * S.view.k + S.view.x, sy = best.y * S.view.k + S.view.y;
  if (sx < 40 || sy < 40 || sx > S.W - 40 || sy > S.H - 40) animateTo(S, { k: S.view.k, x: S.W / 2 - best.x * S.view.k, y: S.H / 2 - best.y * S.view.k }, true);
  announce(S, best);
  kick(S);
}

function announce(S, n) {
  if (!n) return;
  S.el.live.textContent = `${n.label}, ${n.t.label}${n.st ? ', ' + STATUS_TR[n.st] : ''}, ${n.deg} bağ`;
}

function applyRoute(S, route) {
  const id = route?.params?.node || route?.path?.[0];
  const n = id ? S.G.byId.get(id) : null;
  if (n) {
    if (!isVisible(S, n)) { S.hiddenTypes.delete(n.type); if (S.noEdgeOnly && !(n.noEdge || n.refutedBy || noEdgeNeighbour(n))) S.noEdgeOnly = false; persistFilters(S); renderFilters(S); updateCount(S); }
    select(S, n, { centre: true, fromRoute: true });
  } else if (id) {
    S.el.live.textContent = `“${id}” haritada yok`;
    S.el.count.textContent += ` · “${id}” bulunamadı`;
  }
  const q = route?.params?.q;
  if (q) { S.el.q.value = q; S.el.q.dispatchEvent(new Event('input')); S.el.results.hidden = true; }
}

function select(S, n, { centre = false, fromRoute = false } = {}) {
  S.selected = n || null;
  if (n) S.focus = n;
  renderPane(S);
  if (!fromRoute) {
    const h = n ? `#/atlas?node=${encodeURIComponent(n.id)}` : '#/atlas';
    if (location.hash !== h) history.replaceState(null, '', h);
  }
  if (n && centre) requestAnimationFrame(() => centreOn(S, n));
  if (n) announce(S, n);
  kick(S);
}

// ── detail pane ─────────────────────────────────────────────────────────────
function citeArg(S, key) {
  const [i] = key.split(':').map(Number);
  const src = S.selected?.sources[i];
  return toCite(src) ?? key;
}

// pipeline source object → drawer contract { id, kind, title, lesson, minute, image, path, url }
export function toCite(src) {
  if (!src || typeof src !== 'object') return src;
  const out = { ...src, title: src.title || src.label || src.path || src.url };
  if (src.frame) {
    out.kind = out.kind || 'frame';
    out.image = out.image || 'data/' + String(src.frame).replace(/^\/+/, '');
    out.id = out.id || `frame:${src.lesson}@${src.minute}`;
  } else if (src.path) {
    out.kind = out.kind || (/^research\//.test(src.path) ? 'research' : /^indicator_lab\//.test(src.path) ? 'lab' : /^pine\//.test(src.path) ? 'pine' : /^mentor\//.test(src.path) ? 'kb' : 'file');
    out.id = out.id || src.path;
  } else if (src.url) { out.kind = out.kind || 'url'; out.id = out.id || src.url; }
  return out;
}

function sourceLabel(src) {
  if (src && typeof src === 'object') {
    const lm = src.lesson != null ? `${String(src.lesson).replace(/^L/, '')}·${src.minute ?? ''}` : '';
    if (src.frame) return { main: src.label || `Ders ${src.lesson} · ${src.minute}`, sub: 'kare', frame: 'data/' + src.frame };
    const c = toCite(src);
    const kindTr = { research: 'research', lab: 'indicator lab', pine: 'pine', kb: 'mentor KB', file: 'dosya', url: 'bağlantı' }[c.kind] || c.kind;
    return { main: src.label || src.title || src.path || src.url || 'kaynak', sub: [kindTr, lm, src.exists === false ? 'yerelde yok' : ''].filter(Boolean).join(' · ') };
  }
  const s = String(src);
  const m = /^([a-z]+):(.+?)(?:@(.+))?$/i.exec(s);
  if (!m) return { main: s, sub: '' };
  const kindTr = { kb: 'mentor KB', frame: 'kare', research: 'research', onto: 'ontology', ontology: 'ontology', lab: 'indicator lab', pine: 'pine', file: 'dosya' }[m[1]] || m[1];
  return { main: m[3] ? `ders ${m[2].replace(/^L/, '')} · ${m[3]}` : m[2], sub: kindTr };
}

function renderPane(S) {
  const n = S.selected, pane = S.el.pane;
  if (!n) { pane.hidden = true; pane.innerHTML = ''; requestAnimationFrame(() => resize(S)); return; }
  const groups = new Map();
  n.links.forEach((L, j) => {
    const other = L.s === n ? L.t : L.s, out = L.s === n;
    const key = L.style.key;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ L, j, other, out });
  });
  const ordered = LINK_STYLES.filter((st) => groups.has(st.key));
  const chips = [
    n.st && `<span class="atl-st" data-st="${n.st}">${esc(STATUS_TR[n.st])}</span>`,
    n.refutedBy && `<span class="atl-st" data-st="refuted">${n.refutedBy} çürütme bağı</span>`,
  ].filter(Boolean);
  const raw = n.raw;
  const ci = n.ci && typeof n.ci === 'object' ? n.ci : null;
  const fmt = (x) => (typeof x === 'number' ? (x > 0 ? '+' : '') + String(x).replace('-', '−') : x);
  const fmtN = (x) => String(x).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  const metaRows = [
    n.n != null && ['N', fmtN(n.n)],
    ci && ['tahmin', `${fmt(ci.est)} ${ci.unit || ''}`.trim()],
    ci && ci.lo != null && ['%95 CI', `[${fmt(ci.lo)}; ${fmt(ci.hi)}]`],
    ci && ci.metric && ['metrik', ci.metric],
    ci && ci.sample && ['örneklem', ci.sample],
    !ci && n.ci != null && ['CI', String(n.ci)],
    n.oos && ['IS / OOS', n.oos],
    n.layer && ['katman', n.layer],
  ].filter(Boolean);
  pane.innerHTML = `
    <div class="atl-pane-bar">
      <span class="psf-label atl-pane-type"><span class="atl-shape" data-shape="${n.t.shape}" style="--c: var(--atl-type-${n.t.idx % 8})" aria-hidden="true"></span>${esc(n.t.label)}</span>
      <button type="button" class="psf-btn is-quiet atl-close" data-close aria-label="Ayrıntıyı kapat">Kapat</button>
    </div>
    <h2 class="atl-pane-h" tabindex="-1">${esc(n.label)}</h2>
    ${chips.length ? `<p class="atl-pane-st">${chips.join('')}</p>` : ''}
    ${n.summary ? `<p class="atl-pane-sum">${esc(n.summary)}</p>` : '<p class="atl-pane-sum is-empty">Özet yok — kaynakta tanım verilmemiş.</p>'}
    ${n.claim && n.claim !== n.summary ? `<div class="atl-claim"><p class="psf-label">iddia</p><p>${esc(n.claim)}</p></div>` : ''}
    ${n.falsifier ? `<div class="atl-fals"><p class="psf-label">neyle çürür</p><p>${esc(n.falsifier)}</p></div>` : ''}
    ${n.evidence ? `<div class="atl-evid"><p class="psf-label">kanıt</p><p>${esc(n.evidence)}</p></div>` : ''}
    ${metaRows.length ? `<dl class="atl-meta">${metaRows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
    ${n.study ? `<p class="atl-xlink"><a href="#/method/edge?study=${encodeURIComponent(n.study)}">Method’ta tam sonuç: soru, yöntem, uyarılar →</a></p>` : ''}
    ${n.origin === 'kb' ? `<p class="atl-xlink"><a href="#/method/tree">Mentor yöntemi: karar ağacı ve kontrol listeleri → Method</a></p>` : ''}
    <section class="atl-sec">
      <h3 class="psf-label">kaynaklar <span class="psf-num">${n.sources.length}</span></h3>
      ${n.sources.length ? `<ul class="atl-src">${n.sources.map((s, i) => { const l = sourceLabel(s); return `<li><button type="button" data-cite="${i}:-1">${l.frame ? `<img class="atl-src-frame" src="${esc(l.frame)}" alt="" loading="lazy" width="72" height="46">` : ''}<span class="atl-src-main">${esc(l.main)}</span>${l.sub ? `<span class="atl-src-sub psf-label">${esc(l.sub)}</span>` : ''}</button></li>`; }).join('')}</ul>`
        : '<p class="atl-none">Bu düğüme bağlı kaynak yok.</p>'}
    </section>
    <section class="atl-sec">
      <h3 class="psf-label">komşular <span class="psf-num">${n.links.length}</span></h3>
      ${ordered.length ? ordered.map((st) => `
        <div class="atl-nb-group" data-k="${st.key}">
          <p class="atl-nb-h"><svg class="atl-linkglyph" viewBox="0 0 28 10" aria-hidden="true" data-k="${st.key}"><line x1="1" y1="5" x2="${st.end === 'none' ? 27 : 23}" y2="5" stroke-dasharray="${st.dash.join(' ')}"/>${st.end === 'arrow' ? '<path d="M27 5 L21 1.5 L21 8.5 Z"/>' : st.end === 'bar' ? '<line x1="25" y1="0.5" x2="25" y2="9.5" class="bar"/>' : ''}</svg>${esc(st.tr)}</p>
          <ul class="atl-nb">${groups.get(st.key).map(({ L, other, out }) => `
            <li><button type="button" data-goto="${esc(other.id)}">
              <span class="atl-nb-dir psf-num" aria-label="${out ? 'giden' : 'gelen'}">${out ? '→' : '←'}</span>
              <span class="atl-shape" data-shape="${other.t.shape}" style="--c: var(--atl-type-${other.t.idx % 8})" aria-hidden="true"></span>
              <span class="atl-nb-label">${esc(other.label)}</span>
              ${L.label && fold(L.label) !== fold(st.tr) && fold(L.label) !== L.style.key ? `<span class="atl-nb-rel">${esc(L.label)}</span>` : ''}
            </button></li>`).join('')}</ul>
        </div>`).join('') : '<p class="atl-none">Bağsız düğüm: haritada yalnız duruyor.</p>'}
    </section>
    <p class="atl-pane-id psf-num">id · ${esc(n.id)}</p>`;
  pane.hidden = false;
  pane.scrollTop = 0;
  requestAnimationFrame(() => resize(S));
}
