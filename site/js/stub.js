// Placeholder for a view whose module (views/<id>.js) is not on disk yet, so the shell runs alone.
// It is honest about what is missing: which module owns it and which data files it will read.

import { exists } from './ctx.js';
import { esc } from './util.js';

let alive = false;

export async function mount(root, ctx, meta) {
  alive = true;
  root.classList.add('view-stub');
  root.innerHTML = `
    <header class="stub-head">
      <p class="psf-label"><span class="psf-num">${esc(meta.tag)}</span> · ${esc(meta.surface)} · modül ${esc(meta.module)}</p>
      <h1 class="psf-h1">${esc(meta.name)} <span class="stub-gloss">${esc(meta.gloss)}</span></h1>
      <p class="stub-role">${esc(meta.role)}</p>
    </header>
    <section class="psf-empty stub-body" aria-labelledby="stub-h">
      <h2 id="stub-h" class="stub-h">Bu görünüm henüz kurulmadı</h2>
      <p><code>views/${esc(meta.id)}.js</code> diskte yok. Kabuk, modül ${esc(meta.module)} teslim edene kadar bu yer tutucuyu gösteriyor;
         dosya geldiğinde <code>python3 build.py</code> yeterli.</p>
      <h3 class="psf-label">okuyacağı veri</h3>
      <ul class="stub-data">${meta.data.map((d) => `<li data-file="${esc(d)}"><span class="psf-dot" data-st="expired"></span><code>data/${esc(d)}.json</code> <span class="stub-state">kontrol ediliyor…</span></li>`).join('')}</ul>
    </section>`;
  for (const d of meta.data) {
    const ok = await exists(d);
    if (!alive) return;
    const li = root.querySelector(`li[data-file="${CSS.escape(d)}"]`);
    if (!li) continue;
    li.querySelector('.psf-dot').dataset.st = ok ? 'corroborated' : 'refuted';
    li.querySelector('.stub-state').textContent = ok ? 'hazır' : 'yok — pipeline (B) üretmedi';
  }
}

export function unmount() { alive = false; }
