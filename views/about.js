// About — Learn surface. One idea per section: the thesis, the two friends, the cycle the
// four views form, where the data comes from, the honesty rules, the build stamp.
// The maps are derived from js/views.js (views ↔ data) and js/build.js (what exists on disk).

import { VIEWS, ABOUT, TITLE } from '../js/views.js';
import { BUILD } from '../js/build.js';
import { esc, fmtStamp } from '../js/util.js';

const SOURCES = [
  { id: 'onto', label: 'ontology.json', path: '~/markets/mentor/ontology/ontology.json' },
  { id: 'mkb', label: 'MENTOR_KB.md', path: '~/markets/mentor/docs/MENTOR_KNOWLEDGE_BASE.md' },
  { id: 'frames', label: 'frames/', path: '~/markets/mentor/docs/frames/' },
  { id: 'res', label: 'research/*.md', path: '~/markets/research/*/REPORT.md' },
  { id: 'lab', label: 'indicator_lab/', path: '~/markets/indicator_lab/ (state_log, eval, parity)' },
  { id: 'bars', label: 'cTrader bars', path: '~/markets/research/l4u4_confluence/data/<SYM>_<TF>.json' },
];
// planned source → data edges (SPEC v0). The data → view edges come from VIEWS[].data.
const DATA = [
  { id: 'graph', from: ['onto', 'mkb', 'res'] },
  { id: 'kb', from: ['mkb', 'frames'] },
  { id: 'research', from: ['res'] },
  { id: 'ledger.seed', from: ['res', 'lab'] },
  { id: 'state', from: ['lab'] },
  { id: 'candles', from: ['bars'] },
];
const dataKey = (d) => (d.startsWith('candles/') ? 'candles' : d);

function present(id) {
  if (!Array.isArray(BUILD.files)) return null; // unknown (no build yet)
  if (id === 'candles') return BUILD.files.some((f) => f.startsWith('data/candles/'));
  return BUILD.files.includes(`data/${id}.json`);
}
const viewPresent = (id) => (Array.isArray(BUILD.files) ? BUILD.files.includes(`views/${id}.js`) : null);

// ── P₁ → TT → EE → P₂ map ────────────────────────────────────────────────────
function cycleSvg(vertical) {
  const n = VIEWS.length;
  if (!vertical) {
    const W = 960, step = W / n, cy = 46, H = 196;
    const x = (i) => step / 2 + i * step - 70;
    const nodes = VIEWS.map((v, i) => `
      <a class="n" href="#/${v.id}" aria-label="${esc(v.name)} — ${esc(v.gloss)}">
        <circle cx="${x(i)}" cy="${cy}" r="9"/>
        <text class="n-tag" x="${x(i) + 20}" y="${cy - 14}">${esc(v.tag)}</text>
        <text class="n-name" x="${x(i) + 20}" y="${cy + 8}">${esc(v.name)}</text>
        <text class="n-role" x="${x(i) + 20}" y="${cy + 30}">${esc(v.gloss)} · ${esc(v.surface)}</text>
      </a>`).join('');
    const edges = VIEWS.slice(0, -1).map((_, i) =>
      `<path class="e" d="M${x(i) + 118} ${cy} L${x(i + 1) - 18} ${cy}" marker-end="url(#ab-arrow)"/>`).join('');
    const xl = x(n - 1), xf = x(0), yb = 142;
    const ret = `<path class="e e-ret" d="M${xl} ${cy + 44} L${xl} ${yb - 16} Q${xl} ${yb} ${xl - 16} ${yb} L${xf + 16} ${yb} Q${xf} ${yb} ${xf} ${yb - 16} L${xf} ${cy + 18}" marker-end="url(#ab-arrow)"/>`;
    const lbl = `<text class="e-label" x="${(xl + xf) / 2}" y="${yb + 24}" text-anchor="middle">hayatta kalan, bir sonraki problemi kurar — ölen “no edge” olarak kaydedilir</text>`;
    return `<svg class="ab-map" viewBox="-20 0 ${W} ${H}" role="img" aria-label="Popper döngüsü: Atlas, Ledger, Loop, Method ve başa dönüş">
      <defs><marker id="ab-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path class="arrow" d="M0 0 L8 4 L0 8 z"/></marker></defs>
      ${edges}${ret}${nodes}${lbl}</svg>`;
  }
  const W = 340, step = 92, x0 = 40, H = step * n + 24;
  const y = (i) => 30 + i * step;
  const nodes = VIEWS.map((v, i) => `
    <a class="n" href="#/${v.id}" aria-label="${esc(v.name)} — ${esc(v.gloss)}">
      <circle cx="${x0}" cy="${y(i)}" r="9"/>
      <text class="n-tag" x="${x0 + 22}" y="${y(i) - 12}">${esc(v.tag)}</text>
      <text class="n-name" x="${x0 + 22}" y="${y(i) + 9}">${esc(v.name)}</text>
      <text class="n-role" x="${x0 + 22}" y="${y(i) + 30}">${esc(v.gloss)} · ${esc(v.surface)}</text>
    </a>`).join('');
  const edges = VIEWS.slice(0, -1).map((_, i) =>
    `<path class="e" d="M${x0} ${y(i) + 14} L${x0} ${y(i + 1) - 16}" marker-end="url(#ab-arrow)"/>`).join('');
  const ret = `<path class="e e-ret" d="M${x0 - 12} ${y(n - 1)} Q${x0 - 34} ${y(n - 1)} ${x0 - 34} ${y(n - 1) - 22} L${x0 - 34} ${y(0) + 22} Q${x0 - 34} ${y(0)} ${x0 - 14} ${y(0)}" marker-end="url(#ab-arrow)"/>`;
  return `<svg class="ab-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Popper döngüsü: Atlas, Ledger, Loop, Method ve başa dönüş">
    <defs><marker id="ab-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path class="arrow" d="M0 0 L8 4 L0 8 z"/></marker></defs>
    ${edges}${ret}${nodes}</svg>`;
}

// ── sources → data → views (layered graph) ───────────────────────────────────
function flowSvg(narrow) {
  const W = narrow ? 360 : 960;
  const colX = narrow ? [0, 150, 286] : [0, 420, 800];
  const rowH = narrow ? 34 : 40;
  const top = 34;
  const ySrc = (i) => top + i * rowH + rowH / 2;
  const yData = (i) => top + i * rowH + rowH / 2;
  const views = VIEWS;
  const vStep = (SOURCES.length * rowH) / views.length;
  const yView = (i) => top + vStep * i + vStep / 2;
  const H = top + SOURCES.length * rowH + 10;
  const srcIdx = Object.fromEntries(SOURCES.map((s, i) => [s.id, i]));
  const dataIdx = Object.fromEntries(DATA.map((d, i) => [d.id, i]));
  const srcW = narrow ? 104 : 170, dataW = narrow ? 84 : 120;
  const curve = (x1, y1, x2, y2) => { const mx = (x1 + x2) / 2; return `M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`; };

  const e1 = DATA.flatMap((d, j) => d.from.map((s) =>
    `<path class="e${present(d.id) === false ? ' e-ret' : ''}" d="${curve(colX[0] + srcW, ySrc(srcIdx[s]), colX[1] - 6, yData(j))}"/>`)).join('');
  const e2 = views.flatMap((v, k) => [...new Set(v.data.map(dataKey))].filter((d) => d in dataIdx).map((d) =>
    `<path class="e${present(d) === false || viewPresent(v.id) === false ? ' e-ret' : ''}" d="${curve(colX[1] + dataW, yData(dataIdx[d]), colX[2] - 14, yView(k))}"/>`)).join('');

  const srcNodes = SOURCES.map((s, i) => `<g><title>${esc(s.path)}</title><text class="src" x="${colX[0]}" y="${ySrc(i) + 4}">${esc(s.label)}</text></g>`).join('');
  const dataNodes = DATA.map((d, j) => {
    const p = present(d.id);
    const tip = `data/${d.id}${d.id === 'candles' ? '/<SYM>_<TF>' : ''}.json — ${p === null ? 'build yok' : p ? 'mevcut' : 'henüz üretilmedi'}`;
    return `<g><title>${esc(tip)}</title>
      <circle cx="${colX[1]}" cy="${yData(j)}" r="4" style="fill:${p ? 'var(--accent)' : 'var(--bg)'};stroke:${p === false ? 'var(--ink-3)' : 'var(--accent)'};stroke-width:1.5${p === false ? ';stroke-dasharray:2 2' : ''}"/>
      <text class="src" x="${colX[1] + 10}" y="${yData(j) + 4}">${esc(d.id)}</text></g>`;
  }).join('');
  const viewNodes = views.map((v, k) => `<a class="n" href="#/${v.id}"><circle cx="${colX[2] - 6}" cy="${yView(k)}" r="6"/>
      <text class="n-name" style="font-size:${narrow ? 17 : 20}px" x="${colX[2] + 8}" y="${yView(k) + 6}">${esc(v.name)}</text></a>`).join('');
  const heads = ['kaynak · ~/markets', 'data/*.json', 'görünüm'].map((h, i) =>
    `<text class="grp" x="${colX[i] - (i === 2 ? 12 : 0)}" y="14">${h}</text>`).join('');
  return `<svg class="ab-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Veri yolu: kaynak dosyalar, build ile üretilen data dosyaları ve onları okuyan görünümler">
    ${heads}${e1}${e2}${srcNodes}${dataNodes}${viewNodes}</svg>`;
}

let mq, onMq, root_;

function draw() {
  const narrow = mq.matches;
  root_.querySelector('[data-map="cycle"]').innerHTML = cycleSvg(narrow);
  root_.querySelector('[data-map="flow"]').innerHTML = flowSvg(narrow);
}

export function mount(root, ctx) {
  root_ = root;
  root.classList.add('view-about');
  const mod = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
  const files = Array.isArray(BUILD.files) ? BUILD.files : null;
  const dataAll = files ? files.filter((f) => f.startsWith('data/') && f.endsWith('.json')) : [];
  const candleN = dataAll.filter((f) => f.startsWith('data/candles/')).length;
  const dataFiles = dataAll.filter((f) => !f.startsWith('data/candles/')).concat(candleN ? [`data/candles/ ×${candleN}`] : []);
  const viewFiles = VIEWS.map((v) => ({ v, p: viewPresent(v.id) }));

  root.innerHTML = `
  <article class="ab">
    <header class="ab-lede">
      <p class="psf-label">${esc(ABOUT.tag)} hakkında</p>
      <h1 class="ab-title">Her görüş bir <em>conjecture</em>; piyasa onu test eder.</h1>
      <p class="ab-thesis"><strong>${esc(TITLE)}</strong> her piyasa görüşünü, yanıldığımızı neyin göstereceğini
        önceden söyleyen bir iddia olarak tutar. Fiyat anlatıyı, anlatı fiyatı besler; ikisini yan yana koyar,
        neyin hayatta kaldığını ve neyin öldüğünü kaydederiz.</p>
    </header>

    <div class="ab-pair">
      <section aria-labelledby="ab-popper">
        <h2 class="ab-who" id="ab-popper"><span class="psf-label">falsifiability · çürütülebilirlik</span>Karl Popper</h2>
        <p class="ab-rule">Bir görüş, onu neyin çürüteceğini söylüyorsa tutulmaya değer.</p>
        <p>Onay biriktirmek bir şeyi kanıtlamaz; tek bir sağlam karşı örnek yeter. Bu yüzden Ledger’da her satırın
          bir refutation condition’ı vardır — yoksa o bir görüş değil, temennidir.</p>
        <button class="psf-btn is-quiet ab-src" type="button" data-cite="popper">kaynak · Popper</button>
      </section>
      <section aria-labelledby="ab-soros">
        <h2 class="ab-who" id="ab-soros"><span class="psf-label">reflexivity · dönüşlülük</span>George Soros</h2>
        <p class="ab-rule">Katılımcıların inancı fiyatı, fiyat da inancı değiştirir.</p>
        <p>Piyasa dışarıdan izlenen bir nesne değil; anlatı ile fiyat birbirini besleyen bir döngü. Loop her instrument için
          iki şeyi yan yana koyar: anlatının ne iddia ettiği ve fiyatın ne yaptığı.</p>
        <button class="psf-btn is-quiet ab-src" type="button" data-cite="soros">kaynak · Soros</button>
      </section>
    </div>

    <section class="ab-sec" aria-labelledby="ab-cycle-h">
      <div><h2 class="ab-sec-h" id="ab-cycle-h">Döngü</h2><p class="psf-label">P₁ → TT → EE → P₂</p></div>
      <div class="ab-sec-body">
        <p>Dört görünüm, Popper’ın bilgi şemasının dört adımı: problem durumu, deneme teorisi, hata ayıklama,
          yeni problem. Atlas bildiğimizi gösterir; Ledger’a bir conjecture yazılır; Loop’ta piyasa onu test eder;
          dayanan kural Method’a geçer, dayanmayan “no edge” olarak aynı açıklıkla kalır.</p>
        <div class="ab-map-wrap" data-map="cycle"></div>
      </div>
    </section>

    <section class="ab-sec" aria-labelledby="ab-flow-h">
      <div><h2 class="ab-sec-h" id="ab-flow-h">Veri yolu</h2><p class="psf-label">build zamanında, yerelden</p></div>
      <div class="ab-sec-body">
        <p>Çalışma anında hiçbir dış servise gidilmez. <code>python3 build.py</code> yerel dosyaları okur,
          <code>site/data/</code> altına JSON yazar; görünümler yalnızca bunları okur.
          ${files ? 'Kesik çizgi: dosya bu build’de yok.' : 'Henüz build çalışmadı; harita SPEC’teki planı gösteriyor.'}</p>
        <div class="ab-map-wrap" data-map="flow"></div>
      </div>
    </section>

    <section class="ab-sec" aria-labelledby="ab-rules-h">
      <div><h2 class="ab-sec-h" id="ab-rules-h">Dürüstlük kuralları</h2><p class="psf-label">pazarlık konusu değil</p></div>
      <ol class="ab-rules">
        <li><span><strong>Refutation condition’sız görüş yok.</strong> Neyin yanlışladığını söylemeyen iddia Ledger’a girmez.</span></li>
        <li><span><strong>Örneklem görünür.</strong> Research n ve güven aralığı (CI) verdiyse, sonuçla birlikte gösterilir.</span></li>
        <li><span><strong>“No edge” birinci sınıf sonuçtur.</strong> Pozitif bulgularla aynı yerde, aynı puntoda.</span></li>
        <li><span><strong>Hiçbir şey uydurulmaz.</strong> Her iddia bir tıkla kaynağına (ders·dakika, kare, rapor) bağlıdır.</span></li>
        <li><span><strong>Hesap verisi yok.</strong> Pozisyon, bakiye, hesap bilgisi yayınlanmaz; build bunu denetler ve gerekirse durur.</span></li>
        <li><span><strong>Prediction theatre yok.</strong> Location, bias ve falsifier — hedef fiyat kehaneti değil.</span></li>
      </ol>
    </section>

    <section class="ab-sec" aria-labelledby="ab-keys-h">
      <div><h2 class="ab-sec-h" id="ab-keys-h">Klavye</h2></div>
      <ul class="ab-keys">
        <li><kbd class="kbd">${mod}</kbd> <kbd class="kbd">K</kbd> veya <kbd class="kbd">/</kbd> komut paleti</li>
        <li><kbd class="kbd">g</kbd> sonra ${VIEWS.concat(ABOUT).map((v) => `<kbd class="kbd">${v.key}</kbd> ${esc(v.name)}`).join(', ')}</li>
        <li><kbd class="kbd">Esc</kbd> kapat</li>
      </ul>
    </section>

    <section class="ab-sec" aria-labelledby="ab-build-h">
      <div><h2 class="ab-sec-h" id="ab-build-h">Build</h2><p class="psf-label">${esc(TITLE)}</p></div>
      <dl class="ab-build">
        <dt>zaman</dt><dd class="psf-num">${BUILD.time ? esc(fmtStamp(BUILD.time)) : 'build yok — python3 build.py'}</dd>
        <dt>commit</dt><dd class="psf-num">${BUILD.commit ? esc(BUILD.commit) : '—'}</dd>
        <dt>görünümler</dt><dd class="ab-files">${viewFiles.map(({ v, p }) =>
          `<span class="psf-chip" data-tone="${p === false ? 'muted' : 'open'}">${esc(v.id)}${p === false ? ' · yer tutucu' : ''}</span>`).join('')}</dd>
        <dt>veri</dt><dd class="ab-files">${files ? (dataFiles.length ? dataFiles.slice(0, 40).map((f) => `<span class="psf-chip">${esc(f.replace(/^data\//, ''))}</span>`).join('') + (dataFiles.length > 40 ? `<span class="psf-chip" data-tone="muted">+${dataFiles.length - 40}</span>` : '') : '<span class="psf-chip" data-tone="muted">henüz veri yok</span>') : '—'}</dd>
      </dl>
    </section>
  </article>`;

  const CITES = {
    popper: { kind: 'kitap', title: 'Karl Popper — Conjectures and Refutations (1963)', note: 'Ayrıca: Logik der Forschung (1934); Objective Knowledge (1972) — P₁ → TT → EE → P₂ şeması.' },
    soros: { kind: 'kitap', title: 'George Soros — The Alchemy of Finance (1987)', note: 'Reflexivity kavramı. Soros, LSE’de Popper’ın fikirleriyle tanıştı; Open Society adı The Open Society and Its Enemies (1945)’ten gelir.' },
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cite]');
    if (b) ctx.cite(CITES[b.dataset.cite]);
  }, { signal: ctx.signal });

  mq = matchMedia('(max-width: 759px)');
  onMq = () => draw();
  mq.addEventListener('change', onMq);
  draw();
}

export function unmount() {
  mq?.removeEventListener('change', onMq);
  root_ = null;
}
