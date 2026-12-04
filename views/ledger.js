// Ledger (Operate) — conjecture ledger. Every view must carry a refutation condition.
// Contract: mount(root, ctx) / unmount(). Data: ctx.data('ledger.seed'). Edits persist in localStorage.

const LS_KEY = 'ledger.v1'; // ctx.store key (stored as localStorage 'psf:ledger.v1')
const STATUSES = ['open', 'corroborated', 'refuted', 'expired'];
const STATUS_TR = { open: 'açık', corroborated: 'corroborated · dayandı', refuted: 'refuted · çürüdü', expired: 'expired · süresi doldu' };
const STATUS_SHORT = { open: 'açık', corroborated: 'dayandı', refuted: 'çürüdü', expired: 'süresi doldu' };
const INSTRUMENTS = ['XAUUSD', 'EURUSD', 'USDX', 'NAS100'];
const TFS = ['1h', '4h', '1D', '1W'];

let state = null;

// ───────────────────────── storage ─────────────────────────
function loadLocal(store) {
  const j = store && store.get(LS_KEY, null);
  if (!j || typeof j !== 'object') return { overrides: {}, removed: [] };
  return { overrides: j.overrides || {}, removed: j.removed || [] };
}
function saveLocal(local) {
  try { state.ctx.store.set(LS_KEY, local); return true; } catch (e) { return false; }
}

// ───────────────────────── normalisation ─────────────────────────
function pick(o, keys, d) { for (const k of keys) if (o && o[k] != null && o[k] !== '') return o[k]; return d; }
function normTf(tf) {
  if (!tf) return '';
  const s = String(tf).trim();
  const m = { H1: '1h', H4: '4h', D1: '1D', W1: '1W', '1d': '1D', '1w': '1W', D: '1D', W: '1W', '60': '1h', '240': '4h' };
  return m[s] || m[s.toUpperCase()] || s;
}
function normStatus(s) {
  const v = String(s || 'open').toLowerCase();
  if (v.startsWith('corr') || v === 'dayandı' || v === 'survived' || v === 'confirmed') return 'corroborated';
  if (v.startsWith('ref') || v === 'çürüdü' || v === 'dead' || v === 'falsified') return 'refuted';
  if (v.startsWith('exp') || v === 'süresi doldu') return 'expired';
  return 'open';
}
function normEvidence(ev) {
  if (!ev) return [];
  const arr = Array.isArray(ev) ? ev : String(ev).split(/\n/);
  return arr.map(e => {
    if (typeof e === 'string') return { label: e.trim(), href: e.trim() };
    const study = pick(e, ['study'], '');
    return {
      label: pick(e, ['label', 'title', 'name', 'study', 'source', 'id', 'url', 'href', 'path'], ''),
      href: pick(e, ['url', 'href', 'link'], ''),
      path: pick(e, ['path'], ''), study,
      cite: pick(e, ['source_id', 'sourceId', 'cite', 'id'], study ? 'research:' + study : ''),
    };
  }).filter(e => e.label || e.href);
}
function listOf(v) {
  if (v == null || v === '') return [];
  return (Array.isArray(v) ? v : String(v).split(/[,;\s]+/)).map(x => String(x).trim()).filter(Boolean);
}
function normEntry(e, i) {
  const evRaw = pick(e, ['evidence'], null);
  const linksRaw = pick(e, ['evidence_links', 'links', 'sources'], null);
  const summary = typeof evRaw === 'string' && linksRaw ? evRaw : String(pick(e, ['summary', 'evidence_summary'], ''));
  const links = normEvidence(linksRaw || (typeof evRaw === 'string' && !linksRaw ? evRaw : evRaw) || []);
  const t = pick(e, ['testable'], null);
  return {
    id: String(pick(e, ['id', 'key', 'slug'], 'seed-' + i)),
    claim: String(pick(e, ['claim', 'conjecture', 'view', 'title', 'hypothesis'], '')),
    instruments: listOf(pick(e, ['instruments', 'instrument', 'sym', 'symbol', 'market'], '')).map(x => x.toUpperCase()),
    tfs: listOf(pick(e, ['tfs', 'tf', 'timeframe', 'TF'], '')).map(normTf),
    refutation: String(pick(e, ['refutation', 'refutation_condition', 'refutationCondition', 'falsifier', 'refuted_if'], '')),
    status: normStatus(pick(e, ['status', 'state'], 'open')),
    summary,
    evidence: links,
    studyVerdict: String(pick(e, ['study_verdict', 'studyVerdict'], '')),
    testable: t === true || t === false ? t : null,
    created: String(pick(e, ['created', 'opened', 'date', 'created_at', 'start'], '')).slice(0, 10),
    deadline: String(pick(e, ['deadline', 'expires', 'expiry', 'until', 'horizon_date'], '')).slice(0, 10),
    closed: String(pick(e, ['closed', 'resolved', 'closed_at', 'resolved_at'], '')).slice(0, 10),
    note: String(pick(e, ['note', 'notes', 'comment', 'verdict_note', 'n'], '')),
    origin: e.origin || pick(e, ['source'], 'seed'),
  };
}
// DXY and USDX are the same index in this hub
const instMatch = (e, k) => e.instruments.includes(k) || (k === 'USDX' && e.instruments.includes('DXY')) || (k === 'DXY' && e.instruments.includes('USDX'));
function seedList(j) {
  if (!j) return [];
  if (Array.isArray(j)) return j;
  return j.entries || j.conjectures || j.ledger || j.items || [];
}

// ───────────────────────── Popper score ─────────────────────────
// A refutation is "testable" when it states BOTH
//   (a) a threshold — a number, an operator (≤ ≥ < >) or an explicit comparison ("iyi değilse", "eşit ya da kötü", "kaybolursa"), and
//   (b) what/where it is measured — a price event (kapanış, kırılım, BOS, MSB, altı/üstü) or a named test/statistic (OOS, placebo, rastgele/random, CI, walk-forward, E[R], isabet oranı…).
// Otherwise it is "vague". The heuristic can be overridden per entry (field `testable`).
const THRESH_RE = /(\d|[<>≤≥≈]|iyi değil|kötü|eşit|farksız|kaybol|düşer|yüksek değil|aşağı|yukarı|negatif|pozitif)/i;
const ARENA_RE = /(kapan|close|kırıl|break|\bbos\b|\bmsb\b|altında|altına|üstünde|üstüne|above|below|sweep|süpür|\boos\b|\bis\b|placebo|plasebo|rastgele|random|walk-forward|örneklem|\bci\b|ci'|güven aral|brier|gürültü|noise|\bbaz|baseline|\b[zt]\s?[≥>]|e\[r\]|ortalama r\b|isabet|oran|katsayı|korelasyon|skor)/i;
function testability(ref, override) {
  const r = (ref || '').trim();
  const thr = THRESH_RE.test(r), arena = ARENA_RE.test(r);
  const auto = r.length >= 8 && thr && arena;
  return { ok: override === true || override === false ? override : auto, auto, thr, arena, manual: override === true || override === false };
}
function popperScores(entries) {
  const by = {}, all = { n: 0, t: 0, refuted: 0, corroborated: 0 };
  for (const e of entries) {
    const ok = testability(e.refutation, e.testable).ok;
    const keys = e.instruments.length ? e.instruments.map(k => k === 'DXY' ? 'USDX' : k) : ['—'];
    for (const k of new Set(keys)) {
      const b = by[k] = by[k] || { n: 0, t: 0, refuted: 0, corroborated: 0 };
      b.n++; if (ok) b.t++; if (e.status === 'refuted') b.refuted++; if (e.status === 'corroborated') b.corroborated++;
    }
    all.n++; if (ok) all.t++; if (e.status === 'refuted') all.refuted++; if (e.status === 'corroborated') all.corroborated++;
  }
  return { by, all };
}

// ───────────────────────── helpers ─────────────────────────
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toISOString().slice(0, 10);
function h(tag, attrs, html) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  if (html != null) el.innerHTML = html;
  return el;
}

function merged() {
  const { seed, local } = state;
  const removed = new Set(local.removed);
  const out = [];
  const seen = new Set();
  const fix = (o, id) => (o && Array.isArray(o.instruments) && Array.isArray(o.tfs) ? { ...o, id } : { ...normEntry(o || {}, 0), id });
  for (const e of seed) {
    if (removed.has(e.id)) continue;
    out.push(local.overrides[e.id] ? { ...e, ...fix(local.overrides[e.id], e.id) } : e);
    seen.add(e.id);
  }
  for (const [id, e] of Object.entries(local.overrides)) if (!seen.has(id) && !removed.has(id)) out.push(fix(e, id));
  return out;
}

// ───────────────────────── render ─────────────────────────
function render() {
  const root = state.root;
  const all = merged();
  const f = state.filter;
  const q = f.q.trim().toLowerCase();
  const rows = all.filter(e =>
    (f.status === 'all' || e.status === f.status) &&
    (f.inst === 'all' || instMatch(e, f.inst)) &&
    (f.tf === 'all' || e.tfs.includes(f.tf)) &&
    (!q || [e.claim, e.refutation, e.instruments.join(' '), e.tfs.join(' '), e.note, e.summary, e.id, e.studyVerdict].join(' ').toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr')))
  ).sort((a, b) => (b.created || '').localeCompare(a.created || '') || a.id.localeCompare(b.id));

  const counts = { all: all.length };
  STATUSES.forEach(s => counts[s] = all.filter(e => e.status === s).length);
  const insts = [...new Set([...INSTRUMENTS, ...all.flatMap(e => e.instruments).filter(x => x !== 'DXY')])].filter(Boolean);
  const tfOrder = ['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W'];
  const tfs = [...new Set([...TFS, ...all.flatMap(e => e.tfs)])].filter(Boolean).sort((a, b) => (tfOrder.indexOf(a) + 99) % 108 - (tfOrder.indexOf(b) + 99) % 108);

  // Popper strip
  const { by: ps, all: pAll } = popperScores(all);
  const tile = (k, s, label) => {
    const pct = s.n ? Math.round(100 * s.t / s.n) : 0;
    const on = k === 'all' ? f.inst === 'all' : f.inst === k;
    return `<button class="lg-pop ${on ? 'is-on' : ''} ${k === 'all' ? 'is-pool' : ''}" data-inst="${esc(k)}" aria-pressed="${on}">
      <span class="lg-pop-sym">${esc(label || k)}</span>
      <span class="lg-pop-val">${s.n ? pct : '—'}<small>${s.n ? '%' : ''}</small></span>
      <span class="lg-pop-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>
      <span class="lg-pop-n">${s.t}/${s.n} test edilebilir</span>
      <span class="lg-pop-n"><b class="lg-pc">${s.corroborated} dayandı</b> · <b class="lg-pr">${s.refuted} çürüdü</b></span>
    </button>`;
  };
  const empty = { n: 0, t: 0, refuted: 0, corroborated: 0 };
  const others = Object.keys(ps).filter(k => !INSTRUMENTS.includes(k)).sort((a, b) => ps[b].n - ps[a].n);
  root.querySelector('.lg-popper-list').innerHTML = all.length
    ? tile('all', pAll, 'tümü') + INSTRUMENTS.map(k => tile(k, ps[k] || empty)).join('')
    : `<p class="lg-muted">Henüz kayıt yok.</p>`;
  root.querySelector('.lg-popper-more').innerHTML = others.length
    ? `<span class="lg-k">diğer</span> ` + others.map(k => `<button class="lg-mini ${f.inst === k ? 'is-on' : ''}" data-inst="${esc(k)}">${esc(k)} <span>${Math.round(100 * ps[k].t / ps[k].n)}% · ${ps[k].n}</span></button>`).join('')
    : '';

  // filters
  root.querySelector('.lg-status').innerHTML = ['all', ...STATUSES].map(s =>
    `<button class="lg-chip st-${s[0]} ${f.status === s ? 'is-on' : ''}" data-status="${s}" aria-pressed="${f.status === s}">${s === 'all' ? 'hepsi' : esc(STATUS_SHORT[s])}<span>${counts[s]}</span></button>`).join('');
  const selI = root.querySelector('#lg-inst'), selT = root.querySelector('#lg-tf');
  selI.innerHTML = `<option value="all">tüm enstrümanlar</option>` + insts.map(i => `<option ${f.inst === i ? 'selected' : ''}>${esc(i)}</option>`).join('');
  selT.innerHTML = `<option value="all">tüm TF</option>` + tfs.map(i => `<option ${f.tf === i ? 'selected' : ''}>${esc(i)}</option>`).join('');

  // table
  const tb = root.querySelector('.lg-rows');
  if (!rows.length) {
    tb.innerHTML = `<div class="lg-empty">${all.length ? 'Bu filtreyle eşleşen varsayım yok.' : 'Defter boş. İlk varsayımı ekle — ama önce neyin onu çürüteceğini yaz.'}</div>`;
  } else {
    tb.innerHTML = rows.map(e => rowHtml(e)).join('');
  }
  root.querySelector('.lg-count').textContent = `${rows.length} / ${all.length} varsayım`;
  const dirty = Object.keys(state.local.overrides).length + state.local.removed.length;
  root.querySelector('.lg-localinfo').textContent = dirty ? `${dirty} yerel değişiklik bu tarayıcıda saklı` : 'yalnızca seed verisi';
  root.querySelector('.lg-reset').hidden = !dirty;
  const ef = root.querySelector('.lg-row.is-editing form');
  if (ef) wireForm(ef);
}

const VERDICT_TR = { no_edge: 'no edge', edge: 'edge', inconclusive: 'belirsiz', negative: 'negatif' };
function rowHtml(e) {
  const t = testability(e.refutation, e.testable);
  const ev = e.evidence.map((x, i) => {
    const href = x.href || '';
    if (/^https?:|^#|^\.?\//.test(href)) return `<a href="${esc(href)}" ${/^https?:/.test(href) ? 'target="_blank" rel="noopener"' : ''}>${esc(x.label || href)}</a>`;
    return `<button class="lg-cite" data-cite-id="${esc(e.id)}" data-cite-i="${i}" title="${esc(x.path || x.cite || '')}">${esc(x.label || href)}</button>`;
  }).join('');
  const sv = e.studyVerdict ? `<span class="lg-sv sv-${esc(e.studyVerdict)}">çalışma: ${esc(VERDICT_TR[e.studyVerdict] || e.studyVerdict)}</span>` : '';
  const open = state.editing === e.id;
  return `<article role="listitem" class="lg-row st-${e.status[0]} ${open ? 'is-editing' : ''}" data-id="${esc(e.id)}" id="lg-${esc(e.id)}">
    <div class="lg-c lg-c-status"><span class="lg-badge st-${e.status[0]}">${esc(STATUS_SHORT[e.status])}</span></div>
    <div class="lg-c lg-c-claim">
      <p class="lg-claim">${esc(e.claim) || '<em class="lg-muted">(iddia yok)</em>'}</p>
      ${e.summary ? `<p class="lg-summary"><span class="lg-k">kanıt özeti</span> ${esc(e.summary)}</p>` : ''}
      ${e.note ? `<p class="lg-note">${esc(e.note)}</p>` : ''}
    </div>
    <div class="lg-c lg-c-inst"><span class="lg-sym" title="${esc(e.instruments.join(', '))}">${e.instruments.slice(0, 4).map(esc).join(' ') || '—'}${e.instruments.length > 4 ? ` <span class="lg-more">+${e.instruments.length - 4}</span>` : ''}</span><span class="lg-tf">${e.tfs.map(esc).join(' · ') || '—'}</span></div>
    <div class="lg-c lg-c-ref">
      <span class="lg-k">çürütme koşulu</span>
      <p class="lg-ref">${esc(e.refutation) || '<em class="lg-warn">eksik — kayıt geçersiz</em>'}</p>
      <span class="lg-test ${t.ok ? 'ok' : 'vague'}" title="${t.manual ? 'elle işaretlendi' : t.ok ? 'eşik + gözlem alanı var' : (!t.thr ? 'eşik yok (sayı, ≤/≥ ya da açık karşılaştırma)' : 'nerede gözleneceği yok (kapanış, BOS/MSB, OOS, placebo, CI…)')}">${t.ok ? 'test edilebilir' : 'muğlak'}${t.manual ? ' · elle' : ''}</span>
    </div>
    <div class="lg-c lg-c-ev">${ev || '<span class="lg-muted">bağlantı yok</span>'}${sv}
    <div class="lg-c-dates">
      <span><span class="lg-k">açıldı</span> ${esc(e.created || '—')}</span>
      ${e.deadline ? `<span><span class="lg-k">son</span> ${esc(e.deadline)}</span>` : ''}
      ${e.closed ? `<span><span class="lg-k">kapandı</span> ${esc(e.closed)}</span>` : ''}
    </div></div>
    <div class="lg-c lg-c-act">
      <button class="lg-btn lg-edit" data-edit="${esc(e.id)}" aria-expanded="${open}">${open ? 'kapat' : 'düzenle'}</button>
    </div>
    ${open ? `<div class="lg-editor">${formHtml(e)}</div>` : ''}
  </article>`;
}

function formHtml(e) {
  const isNew = !e.id;
  const instOpts = [...new Set([...INSTRUMENTS, ...(e.instruments || [])])];
  const tv = e.testable === true ? 'yes' : e.testable === false ? 'no' : 'auto';
  return `<form class="lg-form" data-id="${esc(e.id || '')}" novalidate>
    <label class="lg-f lg-f-claim"><span>İddia <small>(claim)</small></span>
      <textarea name="claim" rows="2" required placeholder="ör. XAUUSD 4h LONG bias: ucuz bölgeden (q1 altı) MSB ile yukarı dönüş">${esc(e.claim || '')}</textarea></label>
    <label class="lg-f"><span>Enstrüman <small>(virgülle birden çok)</small></span>
      <input name="instrument" list="lg-inst-list" value="${esc((e.instruments || []).join(', '))}" required autocomplete="off" autocapitalize="characters">
      <datalist id="lg-inst-list">${instOpts.map(i => `<option value="${esc(i)}">`).join('')}</datalist></label>
    <label class="lg-f"><span>TF <small>(ör. 4h ya da 1h, 4h)</small></span>
      <input name="tf" list="lg-tf-list" value="${esc((e.tfs || []).join(', '))}" autocomplete="off">
      <datalist id="lg-tf-list">${TFS.map(t => `<option value="${t}">`).join('')}</datalist></label>
    <label class="lg-f"><span>Durum</span>
      <select name="status">${STATUSES.map(s => `<option value="${s}" ${e.status === s ? 'selected' : ''}>${esc(STATUS_TR[s])}</option>`).join('')}</select></label>
    <label class="lg-f lg-f-ref"><span>Çürütme koşulu <b class="lg-req">zorunlu</b></span>
      <textarea name="refutation" rows="2" required placeholder="ör. 4h kapanış 3502.8 (protected) altında olursa çürür">${esc(e.refutation || '')}</textarea>
      <small class="lg-hint" aria-live="polite"></small></label>
    <label class="lg-f"><span>Test edilebilirlik</span>
      <select name="testable"><option value="auto" ${tv === 'auto' ? 'selected' : ''}>otomatik (kural)</option><option value="yes" ${tv === 'yes' ? 'selected' : ''}>test edilebilir (elle)</option><option value="no" ${tv === 'no' ? 'selected' : ''}>muğlak (elle)</option></select></label>
    <label class="lg-f lg-f-ev"><span>Kanıt bağlantıları <small>(her satıra bir URL ya da kaynak id)</small></span>
      <textarea name="evidence" rows="2">${esc((e.evidence || []).map(x => x.href || x.cite || x.label).join('\n'))}</textarea></label>
    <label class="lg-f lg-f-ev"><span>Kanıt özeti</span>
      <textarea name="summary" rows="2">${esc(e.summary || '')}</textarea></label>
    <label class="lg-f"><span>Açıldı</span><input type="date" name="created" value="${esc(e.created || today())}"></label>
    <label class="lg-f"><span>Son tarih</span><input type="date" name="deadline" value="${esc(e.deadline || '')}"></label>
    <label class="lg-f"><span>Kapandı</span><input type="date" name="closed" value="${esc(e.closed || '')}"></label>
    <label class="lg-f lg-f-note"><span>Not <small>(neden çürüdü / dayandı)</small></span>
      <input name="note" value="${esc(e.note || '')}"></label>
    <div class="lg-f-actions">
      <button type="submit" class="lg-btn lg-primary">${isNew ? 'Deftere yaz' : 'Kaydet'}</button>
      <button type="button" class="lg-btn lg-cancel">Vazgeç</button>
      ${isNew ? '' : `<button type="button" class="lg-btn lg-danger lg-del">Sil</button>`}
      <span class="lg-f-msg" role="status"></span>
    </div>
  </form>`;
}

function readForm(form) {
  const fd = new FormData(form);
  const g = k => String(fd.get(k) || '').trim();
  const tv = g('testable');
  return {
    claim: g('claim'), instruments: listOf(g('instrument').toUpperCase()), tfs: listOf(g('tf')).map(normTf), status: g('status') || 'open',
    refutation: g('refutation'), testable: tv === 'yes' ? true : tv === 'no' ? false : null, summary: g('summary'),
    evidence: g('evidence').split('\n').map(s => s.trim()).filter(Boolean).map(s => /^(https?:|#|\.?\/)/.test(s) ? { label: s, href: s } : { label: s, href: '', cite: s }),
    created: g('created'), deadline: g('deadline'), closed: g('closed'), note: g('note'),
  };
}

function wireForm(form) {
  const ref = form.querySelector('[name=refutation]');
  const hint = form.querySelector('.lg-hint');
  const submit = form.querySelector('[type=submit]');
  const upd = () => {
    const v = ref.value.trim();
    const t = testability(v);
    submit.disabled = !v;
    hint.className = 'lg-hint ' + (!v ? 'bad' : t.ok ? 'ok' : 'vague');
    hint.textContent = !v ? 'Çürütme koşulu olmadan kaydedilemez. Neyi görürsen bu görüşten vazgeçersin?'
      : t.ok ? 'Test edilebilir: eşik + nerede gözleneceği var.'
      : `Muğlak: ${!t.thr ? 'bir eşik ekle (seviye, %, ≤/≥, "rastgeleden iyi değilse")' : 'nerede gözleneceğini yaz (4h kapanış, BOS/MSB, OOS, placebo, CI)'}. Kaydedilir ama Popper skorunu düşürür.`;
  };
  ref.addEventListener('input', upd); upd();
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    const d = readForm(form);
    const msg = form.querySelector('.lg-f-msg');
    if (!d.refutation) { msg.textContent = 'Çürütme koşulu zorunlu.'; ref.focus(); return; }
    if (!d.claim) { msg.textContent = 'İddia boş olamaz.'; form.querySelector('[name=claim]').focus(); return; }
    if (!d.instruments.length) { msg.textContent = 'En az bir enstrüman yaz.'; form.querySelector('[name=instrument]').focus(); return; }
    if ((d.status === 'refuted' || d.status === 'corroborated' || d.status === 'expired') && !d.closed) d.closed = today();
    let id = form.dataset.id;
    if (!id) id = 'u-' + Date.now().toString(36);
    const base = merged().find(x => x.id === id) || { origin: 'local' };
    state.local.overrides[id] = { ...base, ...d, id, origin: base.origin || 'local' };
    saveLocal(state.local);
    state.editing = null; state.adding = false;
    renderAdd(); render();
    flash(id);
  });
  form.querySelector('.lg-cancel').addEventListener('click', () => { state.editing = null; state.adding = false; renderAdd(); render(); });
  const del = form.querySelector('.lg-del');
  if (del) del.addEventListener('click', () => {
    const id = form.dataset.id;
    if (!confirm('Bu varsayım silinsin mi? (Çürüyenleri silmek yerine "refuted" olarak işaretlemek defteri dürüst tutar.)')) return;
    delete state.local.overrides[id];
    if (state.seed.some(s => s.id === id)) state.local.removed.push(id);
    saveLocal(state.local); state.editing = null; render();
  });
}

function flash(id) {
  const el = state.root.querySelector(`[data-id="${CSS.escape(id)}"].lg-row`);
  if (el) { el.classList.add('is-flash'); setTimeout(() => el.classList.remove('is-flash'), 1200); }
}

function renderAdd() {
  const box = state.root.querySelector('.lg-addbox');
  const btn = state.root.querySelector('.lg-add');
  btn.setAttribute('aria-expanded', state.adding);
  if (!state.adding) { box.innerHTML = ''; box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<h3 class="lg-addtitle">Yeni varsayım</h3>` + formHtml({ id: '', status: 'open', instruments: state.filter.inst !== 'all' ? [state.filter.inst] : [], tfs: state.filter.tf !== 'all' ? [state.filter.tf] : [], evidence: [], testable: null });
  const form = box.querySelector('form'); wireForm(form);
  form.querySelector('[name=claim]').focus();
}

function doExport() {
  const entries = merged().map(e => ({
    id: e.id, claim: e.claim, instrument: e.instruments, tf: e.tfs, refutation: e.refutation, status: e.status,
    evidence: e.summary, evidence_links: e.evidence.map(x => ({ label: x.label, url: x.href || undefined, path: x.path || undefined, study: x.study || undefined, cite: x.cite || undefined })),
    study_verdict: e.studyVerdict || undefined, testable: e.testable, created: e.created, deadline: e.deadline || undefined, closed: e.closed || undefined, note: e.note || undefined, source: e.origin,
  }));
  const data = { kind: 'psf.ledger', exported: new Date().toISOString(), popper_rule: 'testable = threshold (number/operator/explicit comparison) AND arena (price close/BOS/MSB or OOS/placebo/random/CI); per-entry override in `testable`', entries };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `ledger-${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function doImport(file) {
  const r = new FileReader();
  r.onload = () => {
    try {
      const j = JSON.parse(r.result);
      const list = seedList(j).map(normEntry);
      if (!list.length) throw new Error('boş');
      const missing = list.filter(e => !e.refutation.trim()).length;
      let n = 0;
      for (const e of list) { if (!e.refutation.trim()) continue; state.local.overrides[e.id] = { ...e, origin: 'import' }; state.local.removed = state.local.removed.filter(x => x !== e.id); n++; }
      saveLocal(state.local); render();
      toast(`${n} varsayım içe aktarıldı${missing ? ` · ${missing} tanesi çürütme koşulu olmadığı için atlandı` : ''}.`);
    } catch (e) { toast('İçe aktarma başarısız: geçerli bir ledger JSON değil.'); }
  };
  r.readAsText(file);
}
function toast(t) {
  const el = state.root.querySelector('.lg-toast'); el.textContent = t; el.hidden = false;
  clearTimeout(state.toastT); state.toastT = setTimeout(() => { el.hidden = true; }, 4000);
}

function skeleton(root) {
  root.innerHTML = `
  <section class="lg" aria-labelledby="lg-h">
    <header class="lg-head">
      <div class="lg-title">
        <h1 id="lg-h">Defter <span class="lg-sub" lang="en">conjecture ledger</span></h1>
        <p class="lg-lede">Her görüş bir varsayımdır ve neyin onu çürüteceğini söylemek zorundadır. Çürüyenler silinmez; dayananlarla aynı boyutta durur.</p>
      </div>
      <div class="lg-actions">
        <button class="lg-btn lg-primary lg-add" aria-expanded="false">+ Yeni varsayım</button>
        <button class="lg-btn lg-export">Dışa aktar</button>
        <label class="lg-btn lg-import">İçe aktar<input type="file" accept="application/json,.json" hidden></label>
      </div>
    </header>

    <section class="lg-popper" aria-labelledby="lg-pop-h">
      <div class="lg-popper-def">
        <h2 id="lg-pop-h">Popper skoru</h2>
        <p class="lg-formula"><var>P</var> = <span class="frac"><span>test edilebilir çürütme koşulu</span><span>toplam varsayım</span></span></p>
        <p class="lg-muted lg-rule">Test edilebilir = koşul hem bir <b>eşik</b> (sayı, ≤/≥, “rastgeleden iyi değilse”) hem de <b>neyin, nerede ölçüleceğini</b> (4h kapanış, BOS/MSB, altı/üstü ya da OOS, placebo, CI, E[R], isabet oranı) söyler. Gerisi muğlak. Kural bir sezgiseldir; her kayıtta elle düzeltilebilir. Skor tahminin doğruluğunu değil, görüşün <em>yanlışlanabilirliğini</em> ölçer. Birden çok enstrümanı olan kayıt her birinde sayılır.</p>
      </div>
      <div class="lg-popper-right">
        <div class="lg-popper-list" role="group" aria-label="Enstrümana göre Popper skoru (tıkla: filtrele)"></div>
        <div class="lg-popper-more" role="group" aria-label="Diğer enstrümanlar"></div>
      </div>
    </section>

    <div class="lg-addbox" hidden></div>

    <div class="lg-tools" role="search">
      <input class="lg-q" type="search" placeholder="Ara: iddia, çürütme koşulu, not…" aria-label="Defterde ara">
      <div class="lg-status" role="group" aria-label="Duruma göre filtre"></div>
      <select id="lg-inst" aria-label="Enstrüman"></select>
      <select id="lg-tf" aria-label="Zaman dilimi"></select>
    </div>

    <div class="lg-table" role="list">
      <div class="lg-thead" aria-hidden="true">
        <span>durum</span><span>iddia</span><span>enstrüman · TF</span><span>çürütme koşulu</span><span>kaynak · tarih</span><span></span>
      </div>
      <div class="lg-rows"></div>
    </div>
    <footer class="lg-foot">
      <span class="lg-count"></span>
      <span class="lg-localinfo"></span>
      <button class="lg-link lg-reset" hidden>yerel değişiklikleri sıfırla</button>
    </footer>
    <div class="lg-toast" role="status" hidden></div>
  </section>`;
}

export async function mount(root, ctx) {
  state = { root, ctx, seed: [], local: loadLocal(ctx.store), filter: { q: '', status: 'all', inst: 'all', tf: 'all' }, editing: null, adding: false };
  root.classList.add('view-ledger');
  skeleton(root);
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  if (ctx.route && ctx.route.params) for (const [k, v] of Object.entries(ctx.route.params)) params.set(k, v);
  if (params.get('inst')) state.filter.inst = params.get('inst');
  let seedErr = null;
  try {
    const j = await ctx.data('ledger.seed');
    state.seed = seedList(j).map(normEntry);
  } catch (e) { seedErr = e; state.seed = []; }
  if (!state || state.root !== root) return; // unmounted while loading
  render();
  if (seedErr) toast('ledger.seed yüklenemedi — yalnızca yerel kayıtlar gösteriliyor.');
  if (params.get('id')) {
    const id = params.get('id');
    const el = root.querySelector(`[data-id="${CSS.escape(id)}"].lg-row`);
    if (el) { el.classList.add('is-flash'); el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  }

  root.addEventListener('click', onClick);
  root.querySelector('.lg-q').addEventListener('input', e => { state.filter.q = e.target.value; render(); });
  root.querySelector('#lg-inst').addEventListener('change', e => { state.filter.inst = e.target.value; render(); });
  root.querySelector('#lg-tf').addEventListener('change', e => { state.filter.tf = e.target.value; render(); });
  root.querySelector('.lg-import input').addEventListener('change', e => { if (e.target.files[0]) doImport(e.target.files[0]); e.target.value = ''; });
}

function onClick(ev) {
  const t = ev.target.closest('button');
  if (!t || !state) return;
  if (t.dataset.status) { state.filter.status = t.dataset.status; render(); return; }
  if (t.dataset.inst) { state.filter.inst = t.dataset.inst === 'all' || state.filter.inst === t.dataset.inst ? 'all' : t.dataset.inst; render(); return; }
  if (t.dataset.citeId) {
    const e = merged().find(x => x.id === t.dataset.citeId); const x = e && e.evidence[+t.dataset.citeI];
    if (x && state.ctx.cite) { try { state.ctx.cite(x.study ? { id: x.cite, kind: 'research', title: x.study, path: x.path } : (x.cite || x.label)); } catch (err) { console.warn(err); } }
    return;
  }
  if (t.dataset.edit) {
    state.editing = state.editing === t.dataset.edit ? null : t.dataset.edit; render();
    const f = state.root.querySelector('.lg-row.is-editing form'); if (f) f.querySelector('textarea').focus();
    return;
  }
  if (t.dataset.cite) { try { state.ctx.cite && state.ctx.cite(t.dataset.cite); } catch (e) {} return; }
  if (t.classList.contains('lg-add')) { state.adding = !state.adding; renderAdd(); return; }
  if (t.classList.contains('lg-export')) { doExport(); return; }
  if (t.classList.contains('lg-reset')) {
    if (confirm('Bu tarayıcıdaki tüm defter değişiklikleri silinsin mi? (Önce dışa aktarmak isteyebilirsin.)')) { state.local = { overrides: {}, removed: [] }; saveLocal(state.local); render(); }
  }
}

export function unmount() {
  if (state && state.root) { state.root.removeEventListener('click', onClick); state.root.classList.remove('view-ledger'); state.root.innerHTML = ''; }
  clearTimeout(state && state.toastT);
  state = null;
}

// exported for Loop view reuse (read-only)
export { LS_KEY, normEntry, seedList, testability, instMatch };
