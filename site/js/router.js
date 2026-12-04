// router — hash routes  #/<view>[/<path…>][?k=v]  →  views/<view>.js  mount(root, ctx) / unmount()
// One active view at a time. Same-view hash changes call update(route, ctx) when exported,
// otherwise remount. Missing modules fall back to the shell stub; thrown errors are shown in place.

import { byId, ALL, TITLE } from './views.js';
import { createCtx, has } from './ctx.js';
import { store } from './store.js';
import { esc } from './util.js';

export function parse(hash = location.hash) {
  const raw = String(hash).replace(/^#/, '');
  const [pathPart, query = ''] = raw.split('?');
  const segs = pathPart.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  const params = Object.fromEntries(new URLSearchParams(query));
  return { view: segs[0] || '', path: segs.slice(1), params, hash: '#' + raw };
}

export function toHash(target) {
  const t = String(target).trim();
  if (t.startsWith('#')) return t;
  return '#/' + t.replace(/^\/+/, '');
}

export function navigate(target) {
  const h = toHash(target);
  if (h === location.hash) return;
  location.hash = h;
}

export function createRouter({ outlet, cite, onRoute, stub }) {
  let current = null;    // { id, mod, root, dispose, ctx }
  let ticket = 0;        // guards against out-of-order async mounts
  const cssLinks = new Map();

  async function loadCss(id) {
    for (const [vid, link] of cssLinks) link.disabled = vid !== id;
    if (cssLinks.has(id)) { cssLinks.get(id).disabled = false; return; }
    if (!(await has(`css/${id}.css`))) return;
    const href = new URL(`css/${id}.css`, document.baseURI).href;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.view = id;
    cssLinks.set(id, link);
    await new Promise((res) => { link.onload = link.onerror = res; document.head.append(link); });
  }

  async function loadModule(id) {
    if (!(await has(`views/${id}.js`))) return { mod: stub, missing: true };
    const url = new URL(`views/${id}.js`, document.baseURI).href;
    return { mod: await import(url), missing: false };
  }

  function teardown() {
    if (!current) return;
    try { current.mod.unmount?.(); } catch (e) { console.error(`[router] ${current.id}.unmount`, e); }
    current.dispose();
    current.root.remove();
    current = null;
  }

  function showError(root, id, err) {
    console.error(`[router] view "${id}" failed`, err);
    root.innerHTML = `
      <div class="psf-empty" role="alert">
        <p class="psf-label">hata · views/${esc(id)}.js</p>
        <h1 class="psf-h1">Bu görünüm açılamadı</h1>
        <p>Modül yüklendi ama <code>mount()</code> sırasında hata verdi. Kabuk çalışmaya devam ediyor; diğer görünümler etkilenmez.</p>
        <pre class="psf-pre">${esc(err && (err.stack || err.message) || err)}</pre>
      </div>`;
  }

  async function render() {
    const route = parse();
    const meta = byId(route.view);
    if (!route.view) {
      const last = store.get('lastView');
      location.replace(toHash(last && byId(last) ? last : 'about'));
      return;
    }
    const my = ++ticket;
    onRoute?.(route, meta);

    if (meta && current && current.id === route.view && current.mod.update) {
      current.ctx.route = route;
      try { await current.mod.update(route, current.ctx); } catch (e) { console.error(`[router] ${route.view}.update`, e); }
      return;
    }

    teardown();
    const root = document.createElement('div');
    root.className = 'view-root';
    root.dataset.view = route.view;
    outlet.append(root);

    if (!meta) {
      root.innerHTML = `
        <div class="psf-empty">
          <p class="psf-label">404 · #/${esc(route.view)}</p>
          <h1 class="psf-h1">Böyle bir görünüm yok</h1>
          <p>Mevcut görünümler: ${ALL.map((v) => `<a href="#/${v.id}">${esc(v.name)}</a>`).join(' · ')}</p>
        </div>`;
      current = { id: route.view, mod: {}, root, dispose() {}, ctx: null };
      document.title = TITLE;
      return;
    }

    store.set('lastView', meta.id);
    document.title = meta.id === 'about' ? TITLE : `${meta.name} — ${TITLE}`;
    const { ctx, dispose } = createCtx({ route, navigate, cite });
    root.setAttribute('aria-busy', 'true');

    let mod = stub;
    try {
      const [loaded] = await Promise.all([loadModule(meta.id), loadCss(meta.id)]);
      mod = loaded.mod;
      if (my !== ticket) { dispose(); root.remove(); return; }
      current = { id: meta.id, mod, root, dispose, ctx };
      if (typeof mod.mount !== 'function') throw new Error(`views/${meta.id}.js does not export mount(root, ctx)`);
      await mod.mount(root, ctx, meta);
    } catch (err) {
      if (my !== ticket) return;
      if (!current) current = { id: meta.id, mod: {}, root, dispose, ctx };
      current.mod = {};
      showError(root, meta.id, err);
    } finally {
      root.removeAttribute('aria-busy');
    }
    if (my !== ticket) return;
    root.classList.add('is-in');
    // move focus to the view's first heading for screen readers / keyboard users (not on first load)
    if (render.count++ > 0) {
      const h = root.querySelector('h1, h2, [data-autofocus]');
      const target = h || document.getElementById('main');
      if (target) { if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: true }); }
      window.scrollTo(0, 0);
    }
  }
  render.count = 0;

  window.addEventListener('hashchange', render);
  return { render, get current() { return current; } };
}
