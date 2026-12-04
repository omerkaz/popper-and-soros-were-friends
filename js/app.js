// Shell bootstrap: derive navigation from the manifest, wire theme / palette / drawer / keys, start routing.

import { VIEWS, ABOUT, ALL, byId } from './views.js';
import { theme, data, has } from './ctx.js';
import { BUILD } from './build.js';
import { createRouter, navigate } from './router.js';
import { initDrawer, cite, close as closeDrawer, isOpen as drawerOpen } from './drawer.js';
import { initPalette, open as openPalette, isOpen as paletteOpen } from './palette.js';
import * as stub from './stub.js';
import { esc, fmtStamp, isTyping } from './util.js';

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// ── rail: the four views as Popper's cycle  P₁ → TT → EE → P₂ ↺ ──────────────
function renderCycle() {
  const ROW = 56, X = 22;
  const n = VIEWS.length;
  const y = (i) => ROW / 2 + i * ROW;
  const h = ROW * n;
  // forward edges between consecutive nodes + one return arc on the left: what survived feeds the next problem
  const forward = VIEWS.slice(0, -1).map((_, i) => `<line x1="${X}" y1="${y(i) + 7}" x2="${X}" y2="${y(i + 1) - 7}"/>`).join('');
  const ret = `<path class="cycle-return" d="M${X - 7} ${y(n - 1)} C 3 ${y(n - 1)}, 3 ${y(n - 1)}, 3 ${y(n - 1) - 18} L 3 ${y(0) + 18} C 3 ${y(0)}, 3 ${y(0)}, ${X - 9} ${y(0)}" marker-end="url(#cyc-arrow)"/>`;
  const nodes = VIEWS.map((_, i) => `<circle class="cycle-node" data-i="${i}" cx="${X}" cy="${y(i)}" r="5.5"/>`).join('');
  const svg = `
    <svg class="cycle-graph" viewBox="0 0 34 ${h}" width="34" height="${h}" aria-hidden="true" focusable="false">
      <defs><marker id="cyc-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L8 4 L0 8 z"/></marker></defs>
      <g class="cycle-edges">${forward}${ret}</g>${nodes}
    </svg>`;
  const links = VIEWS.map((v) => `
    <li><a class="cycle-link" href="#/${v.id}" data-view="${v.id}" style="height:${ROW}px">
      <span class="cycle-tag psf-num">${esc(v.tag)}</span>
      <span class="cycle-name">${esc(v.name)}</span>
      <span class="cycle-gloss">${esc(v.gloss)} · ${esc(v.surface)}</span>
    </a></li>`).join('');
  document.getElementById('cycle').innerHTML = `${svg}<ol class="cycle-list">${links}</ol>`;
}

function renderTabbar() {
  document.getElementById('tabbar').innerHTML = ALL.map((v) => `
    <a href="#/${v.id}" data-view="${v.id}" class="tab">
      <span class="tab-tag psf-num">${esc(v.tag)}</span><span class="tab-name">${esc(v.name)}</span>
    </a>`).join('');
}

function markActive(route) {
  const idx = VIEWS.findIndex((v) => v.id === route.view);
  document.querySelectorAll('[data-view]').forEach((a) => {
    if (a.tagName !== 'A') return;
    const on = a.dataset.view === route.view;
    a.classList.toggle('is-active', on);
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
  document.querySelectorAll('.cycle-node').forEach((c) => c.classList.toggle('is-active', +c.dataset.i === idx));
  const meta = byId(route.view);
  const live = document.getElementById('live');
  if (live && meta) live.textContent = `${meta.name} görünümü`;
  document.documentElement.dataset.view = route.view;
}

// ── theme toggle ─────────────────────────────────────────────────────────────
function syncThemeButtons(t) {
  document.querySelectorAll('[data-action="theme"]').forEach((b) => {
    b.setAttribute('aria-label', `Temayı değiştir — şu an ${t === 'dark' ? 'gece' : 'gündüz'}`);
    const lbl = b.querySelector('.theme-label');
    if (lbl) lbl.textContent = t === 'dark' ? 'gece' : 'gündüz';
  });
}

// ── data freshness stamp ─────────────────────────────────────────────────────
async function renderStamp() {
  const elx = document.querySelectorAll('[data-stamp]');
  let iso = null, commit = BUILD.commit;
  try {
    if (await has('data/meta.json')) {
      const m = await data('meta');
      iso = m.built_at || m.generated_at || m.time || null;
    }
  } catch { /* meta optional */ }
  iso = iso || BUILD.time;
  const txt = iso ? `veri · ${fmtStamp(iso)}` : 'veri · build yok';
  elx.forEach((e) => {
    e.textContent = txt;
    e.title = iso ? `Veri ${iso} tarihinde üretildi${commit ? ` · commit ${commit}` : ''}` : 'python3 build.py henüz çalışmadı';
  });
}

// ── keyboard ─────────────────────────────────────────────────────────────────
function initKeys() {
  let gArmed = 0;
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); paletteOpen() ? null : openPalette(); return; }
    if (e.key === 'Escape') { if (drawerOpen()) closeDrawer(); return; }
    if (isTyping() || e.metaKey || e.ctrlKey || e.altKey || paletteOpen()) return;
    if (e.key === '/') { e.preventDefault(); openPalette(); return; }
    if (e.key === 'g') { gArmed = Date.now(); return; }
    if (gArmed && Date.now() - gArmed < 1200) {
      const v = ALL.find((x) => x.key === e.key.toLowerCase());
      gArmed = 0;
      if (v) { e.preventDefault(); navigate(v.id); }
    }
  });
}

function boot() {
  renderCycle();
  renderTabbar();
  document.querySelectorAll('.kbd-mod').forEach((k) => (k.textContent = isMac ? '⌘' : 'Ctrl'));
  document.querySelectorAll('[data-action="theme"]').forEach((b) => b.addEventListener('click', () => theme.toggle()));
  document.querySelectorAll('[data-action="palette"]').forEach((b) => b.addEventListener('click', () => openPalette()));
  theme.subscribe(syncThemeButtons);
  syncThemeButtons(theme.value);
  initDrawer();
  initPalette();
  initKeys();
  renderStamp();
  const router = createRouter({ outlet: document.getElementById('view'), cite, stub, onRoute: (r) => { closeDrawer(); markActive(r); } });
  router.render();
  // console hook for debugging / other agents: window.psf.cite('kb:L1@00:10')
  window.psf = { navigate, cite, theme, data, BUILD, views: ALL.map((v) => v.id), about: ABOUT };
}

boot();
