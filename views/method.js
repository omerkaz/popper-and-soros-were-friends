// Method — Learn surface. The instructor's rules (mentor KB) as a walkable decision tree, tickable
// checklists, a mistakes → correct compare view, his own phrases, and the research verdicts
// ("edge yok" is a result, shown as plainly as "edge var").
//
// Contract: mount(root, ctx) / update(route, ctx) / unmount().  Data: ctx.data('kb'), ctx.data('research').
// Routes: #/method/tree | checklists | mistakes | voice | edge   (+ ?study=<id> on edge)
// Every rule carries its lesson·minute citation; a click opens the frame in the source drawer.

import { esc, fold } from '../js/util.js';

const TABS = [
  { id: 'tree', label: 'Karar ağacı', hint: 'K0 → K8' },
  { id: 'checklists', label: 'Kontrol listeleri', hint: '5.1–5.5' },
  { id: 'mistakes', label: 'Hata → doğrusu', hint: '' },
  { id: 'voice', label: 'Eğitmenin sesi', hint: '' },
  { id: 'edge', label: 'Edge var mı?', hint: 'research' },
];
// cross-reference K-node → checklist (derived from the KB's own section titles)
const K_CHECKS = { K1: ['5.1'], K2: ['5.2'], K3: ['5.2'], K4: ['5.3'], K5: ['5.4', '5.5'], K6: ['5.4'] };
const VERDICT = {
  no_edge: { tr: 'edge yok', tone: 'none', order: 0 },
  inconclusive: { tr: 'kararsız', tone: 'mixed', order: 1 },
  edge: { tr: 'edge var', tone: 'edge', order: 2 },
};

let M = null;

export async function mount(root, ctx) {
  root.classList.add('view-method');
  root.innerHTML = `<div class="mth"><p class="psf-label">yöntem yükleniyor…</p></div>`;
  const [kb, research] = await Promise.all([
    ctx.data('kb').catch((e) => ({ __error: e })),
    ctx.data('research').catch(() => null),
  ]);
  if (ctx.signal.aborted) return;
  if (kb.__error) {
    root.innerHTML = `<div class="psf-empty" role="alert"><p class="psf-label">veri yok · data/kb.json</p>
      <h1 class="psf-h1">Mentor bilgi tabanı henüz üretilmedi</h1><p><code>python3 build.py</code> çalıştırıldığında yöntem buraya gelir. (${esc(kb.__error.message)})</p></div>`;
    return;
  }
  M = { root, ctx, kb, research, lessons: new Map((kb.lessons || []).map((l) => [String(l.lesson), l])), tab: null };
  M.tree = buildTree(kb.decision_tree || { nodes: [] });
  root.innerHTML = shell(M);
  wire(M);
  route(M, ctx.route);
  ctx.commands.register(TABS.map((t) => ({ id: `method-${t.id}`, label: `Method: ${t.label}`, group: 'Method', run: () => ctx.navigate(`#/method/${t.id}`) })));
}

export function update(r, ctx) { if (M) { M.ctx = ctx; route(M, r); } }
export function unmount() { M = null; }

// ── citations ───────────────────────────────────────────────────────────────
function secs(minute) { const [m, s] = String(minute || '0:0').split(':').map(Number); return (m || 0) * 60 + (s || 0); }

function citeObj(M, c, excerpt) {
  const l = M.lessons.get(String(c.lesson));
  let url = null;
  if (l && l.url) { try { const u = new URL(l.url); u.searchParams.set('t', `${secs(c.minute)}s`); url = u.href; } catch { url = l.url; } }
  return {
    id: `frame:${c.lesson}@${c.minute}`, kind: 'frame',
    title: `Ders ${c.lesson} · ${c.minute}${l ? ` — ${l.title}` : ''}`,
    lesson: c.lesson, minute: c.minute,
    image: c.frame ? 'data/' + String(c.frame).replace(/^\/+/, '') : undefined,
    excerpt: excerpt || (l && l.content) || undefined,
    url, path: c.frame ? `mentor/docs/${c.frame}` : undefined,
  };
}

// registry so buttons can carry a small key instead of serialised JSON
function citeKey(M, c, excerpt) {
  M.cites = M.cites || [];
  M.cites.push(citeObj(M, c, excerpt));
  return M.cites.length - 1;
}

function chips(M, cits, excerpt, { thumb = false } = {}) {
  if (!cits || !cits.length) return '';
  return `<span class="mth-cites">${cits.map((c) => {
    const k = citeKey(M, c, excerpt);
    const approx = c.resolved && c.resolved !== 'exact' ? ' title="kare en yakın zaman damgasından"' : '';
    return `<button type="button" class="mth-cite${thumb ? ' has-thumb' : ''}" data-cite="${k}"${approx} aria-label="Kaynak: ders ${esc(c.lesson)}, dakika ${esc(c.minute)}">
      ${thumb && c.frame ? `<img src="data/${esc(c.frame)}" alt="" loading="lazy" width="96" height="61">` : ''}
      <span class="psf-num">${esc(c.lesson)}·${esc(c.minute)}</span></button>`;
  }).join('')}</span>`;
}

// ── decision tree model ─────────────────────────────────────────────────────
// KB shape → one recursive model:  question { id?, text, citations, rules?, options[] }
//   option { label, outcome, citations, next?, sub?: question, synthetic?, end? }
// A branch with an empty condition and children is itself a question ("engel var mı?");
// a branch with a condition, an outcome and children carries a conditional follow-up question.
function convertBranch(b) {
  const kids = b.children || [];
  const cits = b.citations || [];
  if (!kids.length) return { label: b.condition || '', outcome: b.outcome || '', citations: cits, next: b.next || null };
  if (!b.condition) {
    if (kids.length === 1 && /^evet$/i.test(String(kids[0].condition).trim()) && !(kids[0].children || []).length) {
      // "X var mı? → Evet → outcome" reads as one disqualifier among its siblings
      return { label: b.outcome, outcome: kids[0].outcome || '', citations: [...cits, ...(kids[0].citations || [])], next: kids[0].next || null };
    }
    return { label: b.outcome, outcome: '', citations: cits, sub: { text: b.outcome, citations: cits, options: kids.map(convertBranch) } };
  }
  const k0 = kids[0];
  const sub = kids.length === 1 && !k0.condition && (k0.children || []).length
    ? { text: k0.outcome, citations: k0.citations || [], options: k0.children.map(convertBranch) }
    : { text: b.outcome || b.condition, citations: [], options: kids.map(convertBranch) };
  if (b.outcome) sub.options.push({ label: 'Bu soruyu geç', outcome: b.outcome, citations: cits, synthetic: true, end: true });
  return { label: b.condition, outcome: b.outcome || '', citations: cits, next: b.next || null, sub };
}

function buildTree(dt) {
  const order = (dt.nodes || []).map((n) => n.id);
  const nodes = (dt.nodes || []).map((n, i) => {
    const nextK = order[i + 1] || null;
    const q = { id: n.id, text: n.question, citations: n.citations || [], options: (n.branches || []).map(convertBranch) };
    const raw = n.branches || [];
    if (raw.length > 1 && raw.every((b) => !b.condition && !b.next && !(b.children || []).length)) {
      // K6-style: a set of measures, not a fork → show them as rules, one way forward
      q.rules = q.options;
      q.options = nextK ? [{ label: 'Plan bu ölçülere uyuyor', outcome: '', citations: [], next: nextK, synthetic: true }] : [];
    } else if (q.options.length === 1 && /^evet$/i.test(String(q.options[0].label).trim())) {
      q.options.push(nextK
        ? { label: 'Hayır', outcome: '', citations: [], next: nextK, synthetic: true }
        : { label: 'Hayır', outcome: 'Ağaç burada biter: bu dal için derslerde ayrı talimat yok.', citations: [], synthetic: true, end: true });
    }
    return q;
  });
  return { nodes, byId: new Map(nodes.map((n) => [n.id, n])), root: dt.root || order[0], note: dt.note || '' };
}

// replay a path (array of option indices) → trail + current position
function replay(T, path) {
  const trail = [];
  let node = T.byId.get(T.root), q = node, cur = { q, node };
  for (const i of path) {
    const opt = q && q.options[i];
    if (!opt) break;
    trail.push({ node, q, opt });
    if (opt.sub) { q = opt.sub; cur = { q, node }; continue; }
    if (opt.next && T.byId.get(opt.next)) { node = T.byId.get(opt.next); q = node; cur = { q, node }; continue; }
    cur = { end: opt, node, q };
    break;
  }
  return { trail, cur };
}

// first path from the root that reaches node k (for jumping on the map)
function pathTo(T, k) {
  const seen = new Set();
  const dfs = (q, acc) => {
    if (q.id === k) return acc;
    if (q.id) { if (seen.has(q.id)) return null; seen.add(q.id); }
    for (let i = 0; i < q.options.length; i++) {
      const o = q.options[i];
      const nq = o.sub || (o.next && T.byId.get(o.next));
      if (!nq) continue;
      const r = dfs(nq, [...acc, i]);
      if (r) return r;
    }
    return null;
  };
  return dfs(T.byId.get(T.root), []) || [];
}

function outcomeTone(text) {
  const t = fold(text || '');
  if (/retestine emir/.test(t)) return 'go';
  if (/girme|islem yok|durum yok|gecersiz|dikkate alma|sayma|bekle|temkin|zayif|bolge degil|likiditedir|duzelt|iste\b|donus arama|stop kabul|yapi degisti/.test(t)) return 'stop';
  return 'note';
}
const TONE_TR = { go: 'plan', stop: 'dur', note: 'not' };

// ── shell ───────────────────────────────────────────────────────────────────
function shell(M) {
  const v = M.research?.verdict_counts || {};
  return `
  <div class="mth">
    <header class="mth-head">
      <h1 class="psf-h1 mth-h1" data-autofocus tabindex="-1">Method</h1>
      <p class="mth-lede">Eğitmenin grafik okuma akışı, kendi sözleri ve ders·dakika atıflarıyla. Soruları cevapla; yol, dayanak ve kare önüne gelsin.</p>
      <nav class="mth-tabs" role="tablist" aria-label="Method bölümleri">
        ${TABS.map((t) => `<a role="tab" class="mth-tab" href="#/method/${t.id}" data-tab="${t.id}" aria-selected="false" id="mth-tab-${t.id}" aria-controls="mth-panel">
          <span>${esc(t.label)}</span>${t.id === 'edge' && v.no_edge != null ? `<span class="psf-num mth-tab-n">${v.no_edge} yok · ${v.edge || 0} var</span>` : t.hint ? `<span class="psf-num mth-tab-n">${esc(t.hint)}</span>` : ''}</a>`).join('')}
      </nav>
    </header>
    <section class="mth-panel" id="mth-panel" role="tabpanel" tabindex="-1"></section>
  </div>`;
}

function route(M, r) {
  const tab = TABS.some((t) => t.id === r?.path?.[0]) ? r.path[0] : 'tree';
  M.tab = tab;
  M.params = r?.params || {};
  M.root.querySelectorAll('[data-tab]').forEach((a) => {
    const on = a.dataset.tab === tab;
    a.setAttribute('aria-selected', String(on));
    a.tabIndex = on ? 0 : -1;
  });
  const panel = M.root.querySelector('#mth-panel');
  panel.setAttribute('aria-labelledby', `mth-tab-${tab}`);
  M.cites = [];
  panel.innerHTML = ({ tree: renderTree, checklists: renderChecklists, mistakes: renderMistakes, voice: renderVoice, edge: renderEdge })[tab](M);
  if (tab === 'tree') afterTree(M);
  if (tab === 'edge' && M.params.study) {
    const el = panel.querySelector(`[data-study="${CSS.escape(M.params.study)}"]`);
    if (el) { el.open = true; requestAnimationFrame(() => { el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); el.querySelector('summary')?.focus({ preventScroll: true }); }); }
  }
}

function wire(M) {
  const sig = { signal: M.ctx.signal };
  // tabs: arrow-key navigation (links do the routing)
  M.root.querySelector('.mth-tabs').addEventListener('keydown', (e) => {
    const tabs = [...M.root.querySelectorAll('[data-tab]')];
    const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = tabs[(i + d + tabs.length) % tabs.length];
    n.focus(); M.ctx.navigate(n.getAttribute('href'));
  }, sig);

  const panel = M.root.querySelector('#mth-panel');
  panel.addEventListener('click', (e) => {
    const c = e.target.closest('[data-cite]');
    if (c) { M.ctx.cite(M.cites[+c.dataset.cite]); return; }
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'choose') choose(M, +a.dataset.i);
    else if (act === 'back') { const p = getPath(M); p.pop(); setPath(M, p); }
    else if (act === 'restart') setPath(M, []);
    else if (act === 'jump') jump(M, a.dataset.k, a.dataset.step != null ? +a.dataset.step : null);
    else if (act === 'reset-list') resetList(M, a.dataset.list);
    else if (act === 'reveal') { a.closest('.mth-mk').classList.add('is-revealed'); a.remove(); }
  }, sig);
  panel.addEventListener('change', (e) => {
    const cb = e.target.closest('input[type=checkbox][data-list]');
    if (cb) {
      const all = M.ctx.store.get('method.checks', {});
      const arr = all[cb.dataset.list] || [];
      arr[+cb.dataset.i] = cb.checked;
      all[cb.dataset.list] = arr;
      M.ctx.store.set('method.checks', all);
      updateListProgress(M, cb.dataset.list);
      return;
    }
    const quiz = e.target.closest('[data-quiz]');
    if (quiz) { M.ctx.store.set('method.quiz', quiz.checked); route(M, { path: ['mistakes'], params: {} }); M.root.querySelector('[data-quiz]')?.focus(); }
  }, sig);
  panel.addEventListener('input', (e) => {
    const q = e.target.closest('[data-filter]');
    if (q) filterRows(panel, q.value, q.dataset.filter);
  }, sig);
  // walker keys: 1–9 choose, Backspace back
  M.root.addEventListener('keydown', (e) => {
    if (M.tab !== 'tree' || e.target.closest('input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[1-9]$/.test(e.key)) {
      const opt = panel.querySelectorAll('.mth-opts [data-act=choose]')[+e.key - 1];
      if (opt) { e.preventDefault(); opt.click(); }
    } else if (e.key === 'Backspace') {
      if (getPath(M).length) { e.preventDefault(); panel.querySelector('[data-act=back]')?.click(); }
    }
  }, sig);
}

// ── tree tab ────────────────────────────────────────────────────────────────
const getPath = (M) => {
  const p = M.ctx.store.get('method.path', []);
  return Array.isArray(p) && p.every((x) => Number.isInteger(x)) ? p.slice() : [];
};
function setPath(M, p) {
  M.ctx.store.set('method.path', p);
  M.cites = [];
  const panel = M.root.querySelector('#mth-panel');
  panel.innerHTML = renderTree(M);
  afterTree(M);
  const h = panel.querySelector('.mth-q-h, .mth-end-h');
  if (h) { h.focus({ preventScroll: true }); h.closest('.mth-q, .mth-end').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
}
function choose(M, i) { const p = getPath(M); p.push(i); setPath(M, p); }
function jump(M, k, stepIndex) {
  if (stepIndex != null) return setPath(M, getPath(M).slice(0, stepIndex));
  setPath(M, pathTo(M.tree, k));
}

function renderTree(M) {
  const T = M.tree;
  if (!T.nodes.length) return `<p class="psf-empty">Karar ağacı verisi yok.</p>`;
  const { trail, cur } = replay(T, getPath(M));
  const onPath = new Set(trail.map((s) => s.node.id));
  const curK = cur.end ? null : cur.node.id;
  return `
  <div class="mth-tree">
    <div class="mth-walk" aria-live="polite">
      ${trail.length ? `<ol class="mth-trail" aria-label="Cevaplanan sorular">${trail.map((s, i) => `
        <li class="mth-step${s.q.id ? '' : ' is-sub'}">
          <button type="button" class="mth-step-k psf-num" data-act="jump" data-step="${i}" aria-label="${esc(s.q.id || s.node.id)} sorusuna dön, cevabı değiştir">${s.q.id ? esc(s.q.id) : '↳'}</button>
          <div class="mth-step-body">
            <p class="mth-step-q">${esc(s.q.text)}</p>
            <p class="mth-step-a"><span class="mth-ans">${esc(s.opt.label || 'devam')}</span>${s.opt.synthetic ? ' <span class="mth-derived">türetilmiş dal</span>' : ''}</p>
            ${s.opt.outcome && (s.opt.next || s.opt.sub) ? `<p class="mth-step-note">${esc(s.opt.outcome)} ${chips(M, s.opt.citations, s.opt.outcome)}</p>` : ''}
          </div>
        </li>`).join('')}</ol>` : ''}
      ${cur.end ? renderEnd(M, cur, trail) : renderQuestion(M, cur)}
    </div>
    <aside class="mth-map" aria-label="Ağacın tamamı">
      <details class="mth-map-d" ${matchMedia('(min-width: 960px)').matches ? 'open' : ''}>
        <summary class="psf-label">ağacın tamamı · ${T.nodes.length} soru · tıkla, oraya git</summary>
        <ol class="mth-spine">
          ${T.nodes.map((n) => `
          <li class="mth-node${n.id === curK ? ' is-current' : ''}${onPath.has(n.id) ? ' is-walked' : ''}">
            <button type="button" class="mth-node-k" data-act="jump" data-k="${esc(n.id)}" aria-current="${n.id === curK ? 'step' : 'false'}">
              <span class="mth-dot" aria-hidden="true"></span><span class="psf-num">${esc(n.id)}</span><span class="mth-node-q">${esc(n.text)}</span>
            </button>
            <ul class="mth-leaves">${(n.rules || []).map((o) => `<li class="mth-leaf" data-tone="rule"><span class="mth-leaf-m" aria-hidden="true">·</span><span>${esc(trimTo(o.outcome, 60))}</span></li>`).join('')}${n.options.map(leafHtml).join('')}</ul>
          </li>`).join('')}
        </ol>
        <p class="mth-map-note"><span class="psf-num">⊣</span> dur · <span class="psf-num">✓</span> plan · <span class="psf-num">→</span> sonraki soru · <span class="psf-num">◇</span> alt soru${T.note ? ` — ${esc(T.note)}` : ''}</p>
      </details>
    </aside>
  </div>`;
}

function trimTo(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function leafHtml(o) {
  if (o.sub) return `<li class="mth-leaf" data-tone="fork"><span class="mth-leaf-m" aria-hidden="true">◇</span><span>${esc(trimTo(o.label, 56))}</span><ul class="mth-leaves">${o.sub.options.filter((x) => !x.synthetic).map(leafHtml).join('')}</ul></li>`;
  const tone = o.next ? 'next' : outcomeTone(o.outcome);
  const mark = o.next ? `→ ${o.next}` : tone === 'go' ? '✓' : tone === 'stop' ? '⊣' : '•';
  return `<li class="mth-leaf" data-tone="${tone}"><span class="mth-leaf-m psf-num" aria-hidden="true">${esc(mark)}</span><span>${esc(trimTo(o.label || o.outcome, 56))}${o.synthetic ? ' <span class="mth-derived">türetilmiş</span>' : ''}</span></li>`;
}

function renderQuestion(M, cur) {
  const { q, node } = cur;
  const isSub = !q.id;
  const checks = isSub ? [] : (K_CHECKS[node.id] || []).map((id) => (M.kb.checklists || []).find((l) => l.id === id)).filter(Boolean);
  const last = M.tree.nodes[M.tree.nodes.length - 1].id;
  return `
  <div class="mth-q">
    <p class="psf-label mth-q-k">${esc(node.id)}${isSub ? ' · alt soru' : ''} <span class="mth-q-of">/ ${esc(last)}</span></p>
    <h2 class="mth-q-h" tabindex="-1">${esc(q.text)}</h2>
    ${chips(M, q.citations, q.text)}
    ${q.rules ? `<ol class="mth-rules">${q.rules.map((r) => `<li><span>${esc(r.outcome)}</span> ${chips(M, r.citations, r.outcome)}</li>`).join('')}</ol>` : ''}
    <div class="mth-opts" role="group" aria-label="Cevaplar">
      ${q.options.map((o, i) => {
        const dest = o.sub ? 'alt soru' : o.next ? `→ ${o.next}` : TONE_TR[o.end && o.synthetic && !o.outcome ? 'note' : outcomeTone(o.outcome)];
        return `<button type="button" class="mth-opt" data-act="choose" data-i="${i}">
          <span class="mth-opt-n psf-num" aria-hidden="true">${i + 1}</span>
          <span class="mth-opt-t">${esc(o.label || 'devam')}${o.synthetic ? ' <span class="mth-derived">türetilmiş dal</span>' : ''}</span>
          <span class="mth-opt-d psf-label">${esc(dest)}</span>
        </button>`;
      }).join('')}
    </div>
    <div class="mth-q-foot">
      ${getPath(M).length ? `<button type="button" class="psf-btn is-quiet" data-act="back">← Geri</button><button type="button" class="psf-btn is-quiet" data-act="restart">Baştan</button>` : ''}
      ${checks.length ? `<span class="mth-q-checks psf-label">ilgili liste: ${checks.map((l) => `<a href="#/method/checklists" data-list-link="${esc(l.id)}">${esc(l.id)} ${esc(l.title)}</a>`).join(' · ')}</span>` : ''}
    </div>
    <p class="mth-keys psf-label" aria-hidden="true">klavye: 1–${q.options.length} seç · ⌫ geri</p>
  </div>`;
}

function renderEnd(M, cur, trail) {
  const o = cur.end;
  const tone = o.end && !o.outcome ? 'note' : outcomeTone(o.outcome);
  const cits = o.citations || [];
  const frame = cits.find((c) => c.frame);
  const fk = frame ? citeKey(M, frame, o.outcome) : null;
  const lesson = frame && M.lessons.get(String(frame.lesson));
  const pathTxt = trail.map((s) => `${s.q.id || '↳'} ${s.opt.label || 'devam'}`).join(' › ');
  return `
  <div class="mth-end" data-tone="${tone}">
    <p class="psf-label mth-end-k"><span class="mth-end-tone">${esc(TONE_TR[tone])}</span> · ${esc(cur.node.id)} · ${esc(o.label)}</p>
    <h2 class="mth-end-h" tabindex="-1">${esc(o.outcome || 'Bu dalda talimat yok.')}</h2>
    ${frame ? `<figure class="mth-frame">
      <button type="button" data-cite="${fk}" class="mth-frame-btn" aria-label="Kareyi kaynak çekmecesinde aç: ders ${esc(frame.lesson)} · ${esc(frame.minute)}">
        <img src="data/${esc(frame.frame)}" alt="Ders ${esc(frame.lesson)}, ${esc(frame.minute)} anındaki grafik karesi" loading="lazy" width="900" height="572">
      </button>
      <figcaption class="psf-label">ders ${esc(frame.lesson)} · ${esc(frame.minute)}${lesson ? ` — ${esc(lesson.title)}` : ''}${frame.resolved && frame.resolved !== 'exact' ? ' · kare en yakın zaman damgasından' : ''}</figcaption>
    </figure>` : '<p class="mth-none">Bu dal için derste kare/zaman damgası verilmemiş.</p>'}
    ${cits.length ? `<p class="mth-end-cites"><span class="psf-label">dayanak</span> ${chips(M, cits, o.outcome, { thumb: cits.length > 1 })}</p>` : ''}
    <p class="mth-end-path"><span class="psf-label">yol</span> <span class="psf-num">${esc(pathTxt)}</span></p>
    <div class="mth-q-foot">
      <button type="button" class="psf-btn" data-act="back">← Son cevabı değiştir</button>
      <button type="button" class="psf-btn is-quiet" data-act="restart">Baştan</button>
    </div>
  </div>`;
}

function afterTree(M) {
  M.root.querySelectorAll('[data-list-link]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    M.ctx.navigate('#/method/checklists');
    setTimeout(() => {
      const el = M.root.querySelector(`[data-list="${CSS.escape(a.dataset.listLink)}"]`);
      el?.scrollIntoView({ block: 'start' }); el?.querySelector('h2')?.focus({ preventScroll: true });
    }, 60);
  }, { signal: M.ctx.signal }));
}

// ── checklists ──────────────────────────────────────────────────────────────
function renderChecklists(M) {
  const lists = M.kb.checklists || [];
  const state = M.ctx.store.get('method.checks', {});
  return `
  <p class="mth-intro">İşlemden önce tek tek işaretle. İşaretler bu cihazda kalır (localStorage); hiçbir yere gönderilmez.</p>
  <div class="mth-lists">
    ${lists.map((l) => {
      const st = state[l.id] || [];
      const done = l.items.filter((_, i) => st[i]).length;
      return `
      <section class="mth-list" data-list="${esc(l.id)}" aria-labelledby="mth-l-${esc(l.id)}">
        <header class="mth-list-h">
          <h2 id="mth-l-${esc(l.id)}" tabindex="-1"><span class="psf-num">${esc(l.id)}</span> ${esc(l.title)}</h2>
          <span class="mth-prog psf-num" data-prog aria-live="polite">${done}/${l.items.length}</span>
          <button type="button" class="psf-btn is-quiet mth-reset" data-act="reset-list" data-list="${esc(l.id)}" ${done ? '' : 'disabled'}>Sıfırla</button>
        </header>
        <div class="mth-bar" aria-hidden="true"><span style="width:${(done / Math.max(1, l.items.length)) * 100}%"></span></div>
        <ul class="mth-items">
          ${l.items.map((it, i) => `
          <li class="mth-item">
            <input type="checkbox" id="mth-c-${esc(l.id)}-${i}" data-list="${esc(l.id)}" data-i="${i}" ${st[i] ? 'checked' : ''}>
            <label for="mth-c-${esc(l.id)}-${i}">${esc(it.text)}</label>
            ${chips(M, it.citations, it.text)}
          </li>`).join('')}
        </ul>
      </section>`;
    }).join('')}
  </div>`;
}

function updateListProgress(M, id) {
  const sec = M.root.querySelector(`[data-list="${CSS.escape(id)}"]`);
  if (!sec) return;
  const boxes = [...sec.querySelectorAll('input[type=checkbox]')];
  const done = boxes.filter((b) => b.checked).length;
  sec.querySelector('[data-prog]').textContent = `${done}/${boxes.length}`;
  sec.querySelector('.mth-bar span').style.width = `${(done / Math.max(1, boxes.length)) * 100}%`;
  sec.querySelector('.mth-reset').disabled = !done;
  sec.classList.toggle('is-done', done === boxes.length);
}

function resetList(M, id) {
  const all = M.ctx.store.get('method.checks', {});
  delete all[id];
  M.ctx.store.set('method.checks', all);
  M.root.querySelectorAll(`input[data-list="${CSS.escape(id)}"]`).forEach((b) => { b.checked = false; });
  updateListProgress(M, id);
}

// ── mistakes → correct ──────────────────────────────────────────────────────
function renderMistakes(M) {
  const rows = M.kb.mistakes || [];
  const quiz = !!M.ctx.store.get('method.quiz', false);
  return `
  <div class="mth-tools">
    <label class="mth-filter"><span class="sr-only">Hatalarda ara</span>
      <input type="search" data-filter="mk" placeholder="Hatalarda ara: fitil, range, RR…" autocomplete="off"></label>
    <label class="mth-quiz"><input type="checkbox" data-quiz ${quiz ? 'checked' : ''}> Kendini sına: doğruyu önce sen söyle</label>
    <span class="psf-label" data-count="mk">${rows.length} hata</span>
  </div>
  <div class="mth-cmp" role="table" aria-label="Öğrenci hatası ve eğitmenin doğrusu">
    <div class="mth-cmp-h" role="row"><span role="columnheader" class="psf-label">#</span><span role="columnheader" class="psf-label">öğrenci hatası</span><span role="columnheader" class="psf-label">eğitmenin doğrusu</span></div>
    ${rows.map((r) => `
    <div class="mth-mk${quiz ? '' : ' is-revealed'}" role="row" data-row="mk" data-text="${esc(fold(r.mistake + ' ' + r.correction))}">
      <span role="cell" class="psf-num mth-mk-n">${esc(r.n)}</span>
      <p role="cell" class="mth-mk-wrong">${esc(r.mistake)}</p>
      <div role="cell" class="mth-mk-right">
        ${quiz ? `<button type="button" class="psf-btn mth-reveal" data-act="reveal">Doğruyu göster</button>` : ''}
        <p>${esc(r.correction)}</p>
        ${chips(M, r.citations, r.correction)}
      </div>
    </div>`).join('')}
  </div>`;
}

function filterRows(panel, q, kind) {
  const f = fold(q).trim();
  let n = 0;
  panel.querySelectorAll(`[data-row="${kind}"]`).forEach((r) => {
    const hit = !f || r.dataset.text.includes(f);
    r.hidden = !hit; if (hit) n++;
  });
  const c = panel.querySelector(`[data-count="${kind}"]`);
  if (c) c.textContent = f ? `${n} eşleşme` : `${n} hata`;
}

// ── voice ───────────────────────────────────────────────────────────────────
function renderVoice(M) {
  const v = M.kb.voice || {};
  return `
  <div class="mth-voice">
    <ol class="mth-phrases">
      ${(v.phrases || []).map((p) => `
      <li class="mth-phrase">
        <blockquote>${esc(String(p.phrase).replace(/^"|"$/g, ''))}</blockquote>
        <p class="mth-phrase-ctx"><span class="psf-label">${esc(p.context)}</span> ${chips(M, p.citations, p.phrase)}</p>
      </li>`).join('')}
    </ol>
    <aside class="mth-style">
      <h2 class="mth-sub">Öğretme tarzı</h2>
      <ul>${(v.style || []).map((s) => `<li><b>${esc(s.title)}.</b> ${esc(s.text)} ${chips(M, s.citations, s.text)}</li>`).join('')}</ul>
      ${v.tone_guide?.text ? `<h2 class="mth-sub">Ton rehberi</h2><p>${esc(v.tone_guide.text)}</p>` : ''}
    </aside>
  </div>`;
}

// ── research verdicts ───────────────────────────────────────────────────────
// numbers as the reports print them: dot decimals, true minus, explicit plus; thousands with a thin space
function fmtNum(x) { return typeof x === 'number' ? (x > 0 ? '+' : x < 0 ? '−' : '') + String(Math.abs(Math.round(x * 1000) / 1000)) : esc(x); }
const fmtN = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');

function ciPlot(ci) {
  if (!ci || typeof ci.est !== 'number') return '';
  const lo = typeof ci.lo === 'number' ? ci.lo : ci.est, hi = typeof ci.hi === 'number' ? ci.hi : ci.est;
  const m = Math.max(Math.abs(lo), Math.abs(hi), Math.abs(ci.est), 1e-9) * 1.15;
  const X = (v) => 60 + (v / m) * 56;
  const crosses = lo <= 0 && hi >= 0;
  const side = hi < 0 ? 'neg' : lo > 0 ? 'pos' : 'zero';
  return `<svg class="mth-ci" data-side="${side}" viewBox="0 0 120 18" role="img" aria-label="Tahmin ${fmtNum(ci.est)} ${esc(ci.unit || '')}, %95 aralık ${fmtNum(lo)} ile ${fmtNum(hi)}${crosses ? ', sıfırı kapsıyor' : ''}">
    <line class="mth-ci-axis" x1="2" y1="9" x2="118" y2="9"/>
    <line class="mth-ci-zero" x1="60" y1="2" x2="60" y2="16"/>
    <line class="mth-ci-bar" x1="${X(lo).toFixed(1)}" y1="9" x2="${X(hi).toFixed(1)}" y2="9"/>
    <line class="mth-ci-cap" x1="${X(lo).toFixed(1)}" y1="5" x2="${X(lo).toFixed(1)}" y2="13"/>
    <line class="mth-ci-cap" x1="${X(hi).toFixed(1)}" y1="5" x2="${X(hi).toFixed(1)}" y2="13"/>
    <circle class="mth-ci-est" cx="${X(ci.est).toFixed(1)}" cy="9" r="3"/>
  </svg>`;
}

function renderEdge(M) {
  const R = M.research;
  if (!R || !R.studies) return `<p class="psf-empty">Araştırma verisi yok (data/research.json).</p>`;
  const vc = R.verdict_counts || {};
  const studies = [...R.studies].sort((a, b) => (VERDICT[a.verdict]?.order ?? 9) - (VERDICT[b.verdict]?.order ?? 9) || (b.N || 0) - (a.N || 0));
  const groups = Object.keys(VERDICT).map((v) => [v, studies.filter((s) => s.verdict === v)]).filter(([, l]) => l.length);
  const other = studies.filter((s) => !VERDICT[s.verdict]);
  if (other.length) groups.push(['other', other]);
  return `
  <p class="mth-intro mth-edge-lede">${R.count ?? studies.length} çalışma. <b>${vc.no_edge || 0}</b>’inde edge bulunmadı, <b>${vc.inconclusive || 0}</b>’si kararsız, <b>${vc.edge || 0}</b>’inde edge var.
    Hepsi aynı ağırlıkta gösterilir: çürütülen bir fikir, ayakta kalan kadar bilgi taşır. Aralık çizgisi sıfırı kesiyorsa sonuç şanstan ayrışmıyor demektir.</p>
  ${(R.excluded || []).length ? `<p class="mth-excl psf-label">yayımlanmayan: ${R.excluded.length} rapor (hesap verisi içerdiği için)</p>` : ''}
  ${groups.map(([v, list]) => `
  <section class="mth-vgroup" data-verdict="${esc(v)}" aria-labelledby="mth-v-${esc(v)}">
    <h2 class="mth-sub" id="mth-v-${esc(v)}"><span class="mth-vmark" data-verdict="${esc(v)}" aria-hidden="true"></span>${esc(VERDICT[v]?.tr || 'diğer')} <span class="psf-num">${list.length}</span></h2>
    <div class="mth-studies">
      ${list.map((s) => studyHtml(M, s)).join('')}
    </div>
  </section>`).join('')}`;
}

function studyHtml(M, s) {
  const ci = s.ci && typeof s.ci === 'object' ? s.ci : null;
  return `
  <details class="mth-study" data-study="${esc(s.id)}" data-verdict="${esc(s.verdict)}">
    <summary>
      <span class="mth-study-t">${esc(s.title)}</span>
      <span class="mth-study-n psf-num">${s.N != null ? `N ${fmtN(s.N)}` : 'N —'}</span>
      <span class="mth-study-ci">${ci ? `${ciPlot(ci)}<span class="psf-num">${fmtNum(ci.est)} [${fmtNum(ci.lo)}; ${fmtNum(ci.hi)}] ${esc(ci.unit || '')}</span>` : '<span class="psf-label">CI verilmemiş</span>'}</span>
      <span class="mth-study-claim">${esc(s.claim || '')}</span>
    </summary>
    <div class="mth-study-body">
      <p class="mth-study-res"><span class="psf-label">sonuç</span> ${esc(s.result || '')}</p>
      <dl class="mth-study-meta">
        ${s.question ? `<dt>soru</dt><dd>${esc(s.question)}</dd>` : ''}
        ${s.method ? `<dt>yöntem</dt><dd>${esc(s.method)}</dd>` : ''}
        ${s.in_out_of_sample ? `<dt>IS / OOS</dt><dd>${esc(s.in_out_of_sample)}</dd>` : ''}
        ${ci && ci.metric ? `<dt>metrik</dt><dd>${esc(ci.metric)}${ci.sample ? ` · ${esc(ci.sample)}` : ''}</dd>` : ''}
        ${s.n_note ? `<dt>N notu</dt><dd>${esc(s.n_note)}</dd>` : ''}
        ${s.data ? `<dt>veri</dt><dd>${esc(s.data)}</dd>` : ''}
        ${(s.instruments || []).length ? `<dt>enstrüman</dt><dd class="psf-num">${s.instruments.map(esc).join(' · ')}${(s.tfs || []).length ? ` — ${s.tfs.map(esc).join(' · ')}` : ''}</dd>` : ''}
        ${s.date ? `<dt>tarih</dt><dd class="psf-num">${esc(s.date)}</dd>` : ''}
      </dl>
      ${(s.caveats || []).length ? `<div class="mth-caveats"><p class="psf-label">uyarılar</p><ul>${s.caveats.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
      <p class="mth-study-links">
        ${(s.paths || []).map((p) => { M.cites.push({ id: p, kind: 'research', title: s.title, path: p, excerpt: s.result }); return `<button type="button" class="psf-btn" data-cite="${M.cites.length - 1}">Rapor: <span class="psf-num">${esc(p)}</span></button>`; }).join('')}
        <a class="psf-btn is-quiet" href="#/atlas?node=${encodeURIComponent('rs:' + s.id)}">Atlas’ta bağlarını gör →</a>
      </p>
    </div>
  </details>`;
}
