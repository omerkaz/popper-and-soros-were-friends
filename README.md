# popper and soros were friends

A market hub for Ömer's `~/markets` work. Every market view is a **conjecture with an explicit refutation
condition** (Popper). Every instrument shows the **reflexive loop** between narrative and price (Soros).
There's no prediction theatre: only location, bias and falsifiers.

The UI is in Turkish and keeps the trading terms in English (BOS, MSB, order block, bias…).

## Run

```bash
python3 build.py                    # pipeline → site/data, checks, inventory
python3 -m http.server -d site      # → http://localhost:8000/
# or in one step:
python3 build.py --serve 8000
```

`build.py` flags: `--skip-pipeline` (only checks + inventory, e.g. after editing a view), `--keep-going`.
Stdlib only, no network, no paid APIs. Opening the site from `file://` doesn't work because ES modules and
`fetch` need http. Any static server works, and so does GitHub Pages.

After you **add or remove** a file under `site/`, run `python3 build.py --skip-pipeline` again. The shell reads
the file list from `site/js/build.js`, so it never has to probe for missing files (a 404 probe would print a
console error).

## What build.py does (each step is a check that can fail)

1. **pipeline** runs `pipeline/main.py`. If that file doesn't exist, it runs `pipeline/NN_*.py` in order.
   Otherwise it runs every `pipeline/*.py` that has a `__main__` guard. Env: `HUB_ROOT HUB_SITE HUB_DATA MARKETS_ROOT`.
2. **data**: every `site/data/**/*.json` must parse. It reports which contract files are missing.
3. **privacy**: the build **stops** if any JSON object key looks like account data (balance, equity, margin,
   account_id, position_id, login, …). This is a public site.
4. **views**: lists the view modules. Any that are missing show the shell's placeholder.
5. **inventory**: writes `site/js/build.js` (time, git commit, file list) and `site/.nojekyll`.

## Layout

```
build.py                 orchestrator (module A)
pipeline/*.py            data pipeline (module B) → site/data/*.json, SCHEMA.md
site/index.html          shell: rail / top bar, tab bar, source drawer, command palette
site/css/tokens.css      design tokens: the single source of truth for colour, type, space, motion
site/css/shell.css       frame + shared primitives (.psf-*) + About
site/css/<view>.css      per-view styles; the shell loads each one when its view mounts
site/js/views.js         the one list of views; nav, palette, stub and About maps are derived from it
site/js/router.js        hash router  #/<view>[/<path>][?k=v]
site/js/ctx.js           ctx given to views: data(), theme, onTheme, color, navigate, route, cite, store, commands, signal
site/js/store.js         localStorage 'psf:' key/value with subscribe + cross-tab sync
site/js/drawer.js        source drawer (ctx.cite)
site/js/palette.js       Ctrl/Cmd-K palette (views, commands, view commands, Atlas nodes)
site/js/stub.js          placeholder for views not on disk yet
site/views/*.js          views: about (A) · atlas, method (C) · ledger, loop (D)
site/fonts/              Newsreader, IBM Plex Sans, IBM Plex Mono (woff2, OFL 1.1, latin + latin-ext)
```

The view contract (`mount(root, ctx)`, `unmount()`, optional `update(route, ctx)`) and the ctx shape are in
`SPEC.md` and `CONTRACT_NOTES.md`.

## Design system: short version

- **Surfaces:** the shell is a Command/Inspect frame. Atlas = Explore, Ledger = Operate, Loop = Monitor,
  Method = Learn, and About is the only page with an editorial lede.
- **The nav is a graph, not a list.** The four views are drawn as Popper's cycle P₁ → TT → EE → P₂, with a
  return arc (what survives sets the next problem).
- **Type:** Newsreader (editorial serif with optical sizes) for titles, claims and prose; IBM Plex Sans for UI;
  IBM Plex Mono for prices, ids and citations. Labels are **lowercase** mono. CSS `uppercase` under `lang="tr"`
  would turn English terms into "BİAS".
- **Colour:** warm paper and ink in light mode, a night ledger in dark mode. One brass accent means
  "under test / active". Vermilion is reserved for refuted or bearish, verdigris for corroborated or bullish.
  Status shape repeats the meaning: open = hollow ring, corroborated/refuted = filled, expired = dashed.
- **Motion:** one easing family and three durations (120/200/320 ms). The only entrance is a 6px rise with a
  fade. Everything drops to 0 under `prefers-reduced-motion`.
- **Shape:** 2–4px radii, hairline rules, and no glass, gradients or icon tiles. Hierarchy comes from type.

## Keyboard

`Ctrl/⌘ K` or `/` opens the palette · `g` then `a l o m h` jumps to Atlas, Ledger, Loop, Method or Hakkında · `Esc` closes.

## Deploy

GitHub Pages from `omerkaz/popper-and-soros-were-friends`, serving `site/`. The parent agent handles
deploys; module agents don't push.
