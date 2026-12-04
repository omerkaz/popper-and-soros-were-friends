// Source drawer — ctx.cite(source) opens it. Every claim in the hub should be one click from
// where it came from (lesson·minute, frame, report, file). Right sheet on desktop, bottom sheet on phones.

import { data, has } from './ctx.js';
import { esc, trapFocus } from './util.js';

const KIND_TR = {
  kb: 'mentor KB', kitap: 'kitap', frame: 'kare', research: 'research', ontology: 'ontology', onto: 'ontology',
  indicator: 'indicator lab', lab: 'indicator lab', pine: 'pine', url: 'bağlantı', ledger: 'ledger',
};

let el, body, release, opener, sourcesIndex;

function lookupIndex() {
  if (!sourcesIndex) {
    sourcesIndex = has('data/sources.json').then((ok) => (ok ? data('sources') : {}))
      .then((j) => (j && j.sources) || j || {})
      .catch(() => ({}));
  }
  return sourcesIndex;
}

// "kb:L12@14:30" → { kind: 'kb', lesson: 'L12', minute: '14:30' }
function parseId(id) {
  const m = /^([a-z]+):(.+)$/i.exec(id);
  if (!m) return { id };
  const [, kind, rest] = m;
  const at = /^(.+?)@(.+)$/.exec(rest);
  return at ? { id, kind, title: at[1], lesson: at[1], minute: at[2] } : { id, kind, title: rest };
}

async function resolve(src) {
  if (src && typeof src === 'object') return { ...src };
  const id = String(src ?? '');
  const idx = await lookupIndex();
  if (idx[id]) return { id, ...idx[id], indexed: true };
  return { ...parseId(id), unindexed: true };
}

const safeHref = (u) => {
  try {
    const url = new URL(u, document.baseURI);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
};

function render(s) {
  const kind = s.kind ? (KIND_TR[s.kind] || s.kind) : 'kaynak';
  const cite = [s.lesson && `ders ${esc(s.lesson)}`, s.minute && esc(s.minute)].filter(Boolean).join(' · ');
  const href = s.url && safeHref(s.url);
  const img = s.image && safeHref(s.image);
  const external = href && new URL(href).origin !== location.origin;
  body.innerHTML = `
    <p class="psf-label drawer-kind">${esc(kind)}${cite ? ` · <span class="psf-num">${cite}</span>` : ''}</p>
    <h2 class="drawer-title" id="drawer-title" tabindex="-1">${esc(s.title || s.id || 'Kaynak')}</h2>
    ${img ? `<figure class="drawer-fig"><img src="${esc(img)}" alt="${esc(s.title ? s.title + ' — kare' : 'kaynak karesi')}" loading="lazy"></figure>` : ''}
    ${s.note ? `<p class="drawer-text">${esc(s.note)}</p>` : ''}
    ${s.excerpt ? `<blockquote class="drawer-excerpt">${esc(s.excerpt)}</blockquote>` : ''}
    <dl class="drawer-meta">
      ${s.id ? `<dt>id</dt><dd class="psf-num">${esc(s.id)}</dd>` : ''}
      ${s.path ? `<dt>dosya</dt><dd class="psf-num drawer-path">${esc(s.path)}</dd>` : ''}
      ${s.n != null ? `<dt>n</dt><dd class="psf-num">${esc(s.n)}</dd>` : ''}
    </dl>
    ${href ? `<p><a class="psf-btn" href="${esc(href)}" ${external ? 'target="_blank" rel="noopener noreferrer"' : ''}>${external ? 'Kaynağı aç ↗' : 'Kaynağa git'}</a></p>` : ''}
    ${s.unindexed ? `<p class="drawer-note">Bu id için kaynak indeksinde kayıt yok (<code>data/sources.json</code>). Ham id gösteriliyor — hiçbir şey uydurulmadı.</p>` : ''}`;
  const imgEl = body.querySelector('img');
  if (imgEl) imgEl.addEventListener('error', () => imgEl.closest('figure').remove(), { once: true });
}

function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }

export function initDrawer() {
  el = document.getElementById('drawer');
  body = el.querySelector('.drawer-body');
  el.querySelector('[data-close]').addEventListener('click', close);
  document.getElementById('drawer-scrim').addEventListener('click', close);
}

export async function cite(src) {
  if (!el) return;
  opener = document.activeElement;
  body.innerHTML = '<p class="psf-label">yükleniyor…</p>';
  el.hidden = false;
  document.getElementById('drawer-scrim').hidden = false;
  requestAnimationFrame(() => el.classList.add('is-open'));
  document.documentElement.classList.add('has-drawer');
  el.addEventListener('keydown', onKey);
  release?.();
  release = trapFocus(el);
  render(await resolve(src));
  el.querySelector('#drawer-title')?.focus({ preventScroll: true });
}

export function close() {
  if (!el || el.hidden) return;
  el.classList.remove('is-open');
  document.documentElement.classList.remove('has-drawer');
  el.removeEventListener('keydown', onKey);
  release?.(); release = null;
  const done = () => { el.hidden = true; document.getElementById('drawer-scrim').hidden = true; };
  const dur = parseFloat(getComputedStyle(el).transitionDuration) || 0;
  dur ? setTimeout(() => { if (!el.classList.contains('is-open')) done(); }, dur * 1000 + 40) : done();
  if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
}

export const isOpen = () => !!el && !el.hidden;
