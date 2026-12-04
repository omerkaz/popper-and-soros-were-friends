// Command palette — Ctrl/Cmd-K or "/". One input, one ranked list:
// views (from the manifest) · shell commands · commands registered by the active view ·
// Atlas nodes from graph.json (lazy, only if the file exists).

import { ALL } from './views.js';
import { commands, data, has, theme } from './ctx.js';
import { navigate } from './router.js';
import { esc, score, trapFocus } from './util.js';

let root, input, list, release, opener;
let items = [], shown = [], active = 0;
let graphItems = null;

function baseItems() {
  const go = ALL.map((v) => ({
    id: 'go:' + v.id, group: 'Git', label: `${v.name}`, hint: `${v.tag} · ${v.gloss}`,
    keywords: `${v.id} ${v.gloss} ${v.surface} ${v.role}`, run: () => navigate(v.id),
  }));
  const shell = [
    { id: 'theme', group: 'Komut', label: 'Temayı değiştir', hint: theme.value === 'dark' ? 'gündüz' : 'gece',
      keywords: 'theme dark light gece gündüz karanlık açık tema', run: () => theme.toggle() },
    { id: 'top', group: 'Komut', label: 'Sayfanın başına dön', hint: '', keywords: 'top yukarı scroll', run: () => window.scrollTo(0, 0) },
  ];
  return [...go, ...shell];
}

function nodesFrom(j) {
  const nodes = (j && (j.nodes || (j.graph && j.graph.nodes))) || [];
  return nodes
    .map((n) => ({ id: n.id ?? n.key, label: n.label ?? n.name ?? n.title ?? n.id, type: n.type ?? n.kind ?? n.group ?? '' }))
    .filter((n) => n.id != null && n.label)
    .map((n) => ({
      id: 'node:' + n.id, group: 'Atlas', label: String(n.label), hint: String(n.type || ''),
      keywords: `${n.id} ${n.type}`, run: () => navigate(`atlas/${encodeURIComponent(n.id)}`),
    }));
}

async function loadGraph() {
  if (graphItems) return;
  graphItems = [];
  try { if (await has('data/graph.json')) graphItems = nodesFrom(await data('graph')); }
  catch (e) { console.warn('[palette] graph index unavailable:', e.message); }
  if (!root.hidden) refresh();
}

function refresh() {
  const q = input.value;
  items = [...baseItems(), ...commands.all().map((c, i) => ({ group: 'Bu görünüm', id: c.id || 'v' + i, ...c })), ...(graphItems || [])];
  if (!q.trim()) {
    shown = items.filter((it) => it.group !== 'Atlas').slice(0, 30);
  } else {
    shown = items
      .map((it) => ({ it, s: Math.max(score(q, it.label), score(q, it.keywords || '') - 200) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40)
      .map((x) => x.it);
  }
  active = Math.min(active, Math.max(0, shown.length - 1));
  draw();
}

function draw() {
  let last = null;
  list.innerHTML = shown.length
    ? shown.map((it, i) => {
        const head = it.group !== last ? `<li class="pal-group" role="presentation">${esc(it.group)}</li>` : '';
        last = it.group;
        return `${head}<li role="option" id="pal-opt-${i}" class="pal-item${i === active ? ' is-active' : ''}" aria-selected="${i === active}" data-i="${i}">
          <span class="pal-label">${esc(it.label)}</span>${it.hint ? `<span class="pal-hint">${esc(it.hint)}</span>` : ''}</li>`;
      }).join('')
    : `<li class="pal-none" role="presentation">Eşleşme yok — sorguyu kısaltmayı dene.</li>`;
  input.setAttribute('aria-activedescendant', shown.length ? `pal-opt-${active}` : '');
  const a = list.querySelector('.is-active'); // keep the active row visible (list is position:relative)
  if (a) {
    const top = a.offsetTop - 28, bottom = a.offsetTop + a.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = Math.max(0, top);
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }
}

function run(i) {
  const it = shown[i];
  if (!it) return;
  close();
  try { it.run(); } catch (e) { console.error('[palette]', it.id, e); }
}

function onKey(e) {
  if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % Math.max(1, shown.length); draw(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + shown.length) % Math.max(1, shown.length); draw(); }
  else if (e.key === 'Enter') { e.preventDefault(); run(active); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
}

export function initPalette() {
  root = document.getElementById('palette');
  input = root.querySelector('input');
  list = root.querySelector('[role="listbox"]');
  input.addEventListener('input', () => { active = 0; refresh(); });
  input.addEventListener('keydown', onKey);
  list.addEventListener('click', (e) => { const li = e.target.closest('.pal-item'); if (li) run(+li.dataset.i); });
  list.addEventListener('pointermove', (e) => {
    const li = e.target.closest('.pal-item');
    if (li && +li.dataset.i !== active) { active = +li.dataset.i; draw(); }
  });
  root.addEventListener('click', (e) => { if (e.target === root) close(); });
  root.querySelector('[data-close]').addEventListener('click', close);
}

export function open() {
  if (!root.hidden) { input.select(); return; }
  opener = document.activeElement;
  root.hidden = false;
  requestAnimationFrame(() => root.classList.add('is-open'));
  input.value = '';
  active = 0;
  refresh();
  input.focus();
  release = trapFocus(root);
  loadGraph();
}

export function close() {
  if (root.hidden) return;
  root.classList.remove('is-open');
  root.hidden = true;
  release?.(); release = null;
  if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
}

export const isOpen = () => root && !root.hidden;
