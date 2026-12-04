// ctx — the object every view receives in mount(root, ctx).
// Shared, process-wide pieces (data cache, theme, command registry) live here once;
// createCtx() wraps them per mount so listeners/commands are removed automatically on unmount.

import { store } from './store.js';
import { BUILD } from './build.js';

// ── inventory: which files exist under site/ ────────────────────────────────
// build.py writes the file list into js/build.js, so the shell never has to probe (a 404
// probe would print a console error). Without a build it falls back to HEAD requests.
const probes = new Map();
export function has(rel) {
  const clean = String(rel).replace(/^\.?\/+/, '');
  if (Array.isArray(BUILD.files)) return Promise.resolve(BUILD.files.includes(clean));
  if (!probes.has(clean)) {
    probes.set(clean, fetch(new URL(clean, document.baseURI), { method: 'HEAD', cache: 'no-cache' })
      .then((r) => r.ok).catch(() => false));
  }
  return probes.get(clean);
}

// ── data: fetch site/data/<name>.json once, share the promise ────────────────
const cache = new Map();
const DATA_BASE = new URL('data/', document.baseURI);

export function data(name) {
  const clean = String(name).replace(/^\/+/, '').replace(/\.json$/i, '');
  if (!cache.has(clean)) {
    const url = new URL(clean + '.json', DATA_BASE);
    const p = fetch(url, { cache: 'no-cache' }).then(async (r) => {
      if (!r.ok) throw new Error(`veri yüklenemedi: ${clean}.json (${r.status})`);
      return r.json();
    });
    p.catch(() => cache.delete(clean)); // failures are retried next time
    cache.set(clean, p);
  }
  return cache.get(clean);
}

// Cheap existence probe for the stub/about inventories (does not parse or cache the body).
export function exists(name) {
  return has('data/' + String(name).replace(/^\/+/, '').replace(/\.json$/i, '') + '.json');
}

// ── theme ─────────────────────────────────────────────────────────────────────
const themeSubs = new Set();
export const theme = {
  get value() { return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'; },
  set(next) {
    const t = next === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    store.set('theme', t);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() || meta.content;
    for (const fn of [...themeSubs]) { try { fn(t); } catch (e) { console.error('[theme]', e); } }
  },
  toggle() { this.set(this.value === 'dark' ? 'light' : 'dark'); },
  subscribe(fn) { themeSubs.add(fn); return () => themeSubs.delete(fn); },
};

// Resolve a token to a concrete colour string (for canvas). Resolved through a probe element
// so var() chains and oklch() come back as something canvas understands (rgb/oklch per browser).
let probe;
export function color(varName) {
  if (!probe) {
    probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    probe.setAttribute('aria-hidden', 'true');
    document.body.append(probe);
  }
  probe.style.color = `var(${varName.startsWith('--') ? varName : '--' + varName})`;
  return getComputedStyle(probe).color;
}

// ── command registry (read by the palette) ───────────────────────────────────
const commandSets = new Set();
export const commands = {
  register(list) {
    const set = (Array.isArray(list) ? list : [list]).filter((c) => c && c.label && typeof c.run === 'function');
    commandSets.add(set);
    return () => commandSets.delete(set);
  },
  all() { return [...commandSets].flat(); },
};

// ── per-mount ctx ────────────────────────────────────────────────────────────
export function createCtx({ route, navigate, cite }) {
  const ac = new AbortController();
  const offs = [];
  const ctx = {
    data,
    get theme() { return theme.value; },
    onTheme(fn) { const off = theme.subscribe(fn); offs.push(off); return off; },
    color,
    navigate,
    route,
    cite,
    store,
    commands: { register(list) { const off = commands.register(list); offs.push(off); return off; } },
    signal: ac.signal,
  };
  const dispose = () => { ac.abort(); offs.splice(0).forEach((off) => off()); };
  return { ctx, dispose };
}
