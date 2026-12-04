# popper-and-soros-were-friends — market hub (SPEC v0)

Owner: Ömer. Goal: one web app that raises comprehension per minute for his markets work, built on what already exists in ~/markets.
Name (verbatim, lowercase, as the product title): **popper and soros were friends**.

## Idea (the one sentence)
Popper: a view is only worth holding if it says what would refute it. Soros: markets are reflexive — price moves the narrative that moves price.
So the hub treats every market view as a **conjecture with an explicit refutation condition**, shows the **reflexive loop** (narrative ↔ price) for each instrument,
and keeps a **ledger** of what survived and what died. No prediction theatre; location, bias and falsifiers.

## Surfaces (one primary per view — see claude-design skill, "Surface-First")
1. **Atlas (Explore)** — graph map of everything we know: ontology.json nodes + mentor KB glossary + research findings; click → detail pane with sources.
2. **Ledger (Operate)** — conjectures table: claim, instrument, TF, refutation condition, status (open / corroborated / refuted / expired), evidence links. Add/close entries (localStorage + export JSON).
3. **Loop (Monitor)** — per instrument (XAUUSD EURUSD USDX NAS100): bias, zone, protected/target, Gann73 tags from indicator_lab state, candles from cached cTrader data, and a reflexivity panel (what the current narrative claims vs what price did).
4. **Method (Learn)** — the instructor's rules (KB) as a decision tree + checklists, each with lesson·minute citation and the frame image; research verdicts ("what has NO edge") shown as first-class results.

## Constraints
- Static site, no backend, no paid APIs, no secrets, **no account/position/balance data** (public GitHub Pages). Data is baked at build time from local files.
- Build: `python3 build.py` → `site/` (index.html + assets + data/*.json). Deploy: GitHub Pages from repo `omerkaz/popper-and-soros-were-friends` (public) — parent agent deploys, subagents do NOT push.
- Free tech choice per module, but ship vanilla ES modules + one tiny shared contract (below). No build toolchain requirement beyond Python; if a lib is used, vendor it into site/vendor/ (pinned, license noted). Must work offline from file:// where feasible and on a phone (touch, 44px targets, reduced-motion respected).
- Design: original, not a SaaS template. Run the slop self-audit (claude-design skill). Dark + light, Turkish UI copy with English terms kept (BOS, MSB, order block…). Typography chosen deliberately, not Inter-by-default.
- Honesty rules: show sample sizes and CIs where research gave them; "no edge" results are displayed as plainly as positive ones; nothing invented.

## Shared contract
- `site/index.html` is the shell: hash router `#/atlas`, `#/ledger`, `#/loop`, `#/method`, `#/about`. Each view is an ES module `site/views/<name>.js` exporting `mount(root, ctx)` and `unmount()`.
- `ctx = { data(name) -> Promise<json> (fetches site/data/<name>.json, cached), theme, navigate(hash), cite(sourceId) -> opens source drawer, store }`.
- Data files (produced by build.py, schema in site/data/SCHEMA.md): `graph.json`, `kb.json`, `research.json`, `ledger.seed.json`, `state.json`, `candles/<SYM>_<TF>.json`, `meta.json`.
- Styling: `site/css/tokens.css` (CSS variables, owned by shell agent) + per-view css file.

## Module ownership (parallel agents must only write inside their own paths)
- A. shell + design system + About + build/deploy glue: `site/index.html, site/css/tokens.css, site/css/shell.css, site/js/*, build.py (orchestrator only), README.md, site/views/about.js`
- B. data pipeline: `pipeline/*.py` (called by build.py), `site/data/*`, `site/data/SCHEMA.md`
- C. Atlas + Method views: `site/views/atlas.js, site/views/method.js, site/css/atlas.css, site/css/method.css`
- D. Ledger + Loop views: `site/views/ledger.js, site/views/loop.js, site/css/ledger.css, site/css/loop.css`

Sources on disk: ~/markets/mentor/ontology/ontology.json (+ render.py, template.html), ~/markets/mentor/docs/MENTOR_KNOWLEDGE_BASE.md, ~/markets/mentor/docs/frames/ (screenshots), ~/markets/research/*/REPORT.md|*.md (gann_breaks, gann_box_len, hedge_band, l4u4_confluence, range_candles, ...), ~/markets/indicator_lab/ (journal/state_log.csv, eval_report.md, parity_report.md, reviews/), ~/markets/pine/, cTrader bars ~/markets/research/l4u4_confluence/data/<SYM>_<H1|H4|D1>.json.
