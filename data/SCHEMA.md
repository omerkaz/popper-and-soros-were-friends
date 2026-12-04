# site/data — schema (v1)

Produced by `python3 pipeline/run.py` (called from `build.py`), checked by `python3 pipeline/validate.py`
(exit 1 + list of problems on any failure). All JSON is UTF-8 with **sorted keys**; every file except
`meta.json` (`built_utc`) is a pure function of the local sources, so re-running without source changes gives
byte-identical files. Set `SOURCE_DATE_EPOCH` to make `meta.json` reproducible too.

Paths inside the data (`path`, `paths`, `src`) are relative to the `~/markets` repo
(`https://github.com/omerkaz/markets/blob/main/<path>`). Frame paths (`frame`) are relative to `site/data/`.

Public-site rule: no account identifiers, money or trade-position data, credentials, nothing from the agent's
config dir. `validate.py` greps every output for such patterns. The own-account audit (`research/audit_2026-10`)
is excluded from research data.

| file | what | built by |
|---|---|---|
| `graph.json` | Atlas graph: ontology + KB glossary + research findings + instruments + sources | `build_graph.py` |
| `kb.json` | Mentor knowledge base §0–9 as structured data, every citation parsed | `build_kb.py` |
| `frames/` | only the cited lesson frames, ≤ 900 px wide, + `frames/manifest.json` | `build_kb.py` |
| `research.json` | one record per study, verdicts with N / CI | `build_research.py` (`studies.py`) |
| `ledger.seed.json` | seed conjectures with refutation condition + status | `build_research.py` (`studies.py`) |
| `state.json` | latest indicator state per symbol × TF | `build_state.py` |
| `candles/<SYM>_<TF>.json` | last 600 bars, SYM ∈ XAUUSD EURUSD USDX NAS100, TF ∈ 1h 4h 1D | `build_state.py` |
| `meta.json` | build time, git, source/output hashes, counts | `build_meta.py` |

---

## Shared: citation object

Every mentor citation in `kb.json` (and frame sources in `graph.json`) is

```json
{"lesson": "05", "minute": "13:39", "frame": "frames/05_r2qrLk6Bdao/05_1354.jpg", "resolved": "exact"}
```

- `lesson` 01–08 (see `kb.lessons`), `minute` = mm:ss in the video as cited in the KB.
- `frame` always exists under `site/data/` (validator enforces). The frame may differ from the minute (the KB
  author picked the closest informative frame).
- `resolved`: `exact` (full citation in the KB) · `lookup` (short decision-tree citation `[05·09:18]` resolved via a
  full citation with the same lesson+minute) · `nearest` (fallback: closest frame on disk; currently unused).
  `frame_cited` appears only if the cited file was missing and a fallback was used.

---

## graph.json

```json
{
 "counts": {"nodes": 141, "edges": 322, "by_type": {...}, "by_kind": {...}},
 "ontology": {"title": "...", "version": "2026-12-02", "principle": "...", "statuses": {"T": {...}, "Y": {...}, "A": {...}, "M": {...}}},
 "nodes": [Node, ...],     // sorted by id
 "edges": [Edge, ...]      // sorted by from, to, kind
}
```

**Node** (required: `id, label, type, group, summary, sources`)

| field | type | notes |
|---|---|---|
| `id` | string | ontology ids kept verbatim (`revedge`, `w1`, …); `kb:<slug>` glossary; `rs:<study id>` finding; `inst:<SYM>`; `src:<path or url>` |
| `type` | `concept \| rule \| finding \| instrument \| source` | ontology `iddia` → finding, `kural` → rule, other kinds → concept |
| `group`, `group_label` | string | ontology section id (`worlds actors states mech events method`), `kb-glossary`, `research`, `instrument`, `source` |
| `summary` | string | ontology body / glossary definition / study result |
| `sources` | array | `{label, path?, url?, exists?}` or, for glossary nodes, citation-like `{label, lesson, minute, frame}` |
| `origin` | string | `ontology \| kb \| research` |
| ontology extras | | `status` (T/Y/A/M, see `ontology.statuses`), `falsifier`, `evidence`, `ontology_kind` |
| finding extras | | `verdict`, `claim`, `N`, `ci`, `in_out_of_sample`, `study` |
| glossary extras | | `contradictions` (codes `Ç1…Ç9`, see `kb.uncovered.contradictions`) |

```json
{"id": "rs:gann_breaks", "type": "finding", "group": "research", "label": "Gann 144 kutusu: L4/U4 geri-giriş → MID",
 "summary": "MID'in kutu ucundan önce gelme oranı çoğunlukla %39–46 …", "verdict": "no_edge", "N": 1345,
 "ci": {"metric": "Havuz 1h E[R], SL=L/H", "est": -0.08, "lo": -0.14, "hi": -0.02, "unit": "R", "sample": "full (IS/OOS ayrımı yok)"},
 "sources": [{"label": "research/gann_breaks/REPORT.md", "path": "research/gann_breaks/REPORT.md"}], "study": "gann_breaks", "origin": "research"}
```

**Edge** (required: `from, to, kind`; every endpoint exists — validator enforces)

| field | notes |
|---|---|
| `kind` | `supports \| refutes \| depends_on \| derived_from \| example_of` |
| `origin` | why the edge exists — only explicit references, never inferred similarity: |
| | `ontology` — `node.links`; `rel` keeps the Turkish label, kind/direction from a fixed map in `build_graph.py` (e.g. `w3 içerir fib` → `fib example_of w3`) |
| | `ontology.poi` — ontology node cites a file: `node derived_from src:…`; if the file is a study report: `rs:study → node`, kind = `refutes` (verdict no_edge) · `supports` (edge) · `derived_from` (inconclusive) |
| | `kb` — glossary node `derived_from` the KB source node |
| | `kb.related` — the KB's "İlgili:" cross reference, encoded as `depends_on` with `rel: "İlgili"` (read as "see also") |
| | `research.path` — finding `derived_from` its report file(s); `research.data` — finding `depends_on` each instrument it used |
| | `research.mention` — curated study→study reference; `evidence` is a verbatim quote from the FROM report (checked at build) |
| `rel`, `evidence` | optional label / verbatim quote |

```json
{"from": "rs:yas_pivots", "to": "revedge", "kind": "refutes", "origin": "ontology.poi", "evidence": "revedge POI cites research/yas_pivots/REPORT.md"}
```

---

## kb.json

Source: `mentor/docs/MENTOR_KNOWLEDGE_BASE.md`. Text fields are plain text (markdown bold/backticks and citation
markers removed); citations are moved into `citations: [Citation]` next to the text they belonged to.

```json
{
 "title": "...", "source": "mentor/docs/MENTOR_KNOWLEDGE_BASE.md", "intro": "...",
 "lessons": [{"lesson": "01", "title": "...", "url": "https://www.youtube.com/watch?v=...", "duration": "13:06", "content": "...", "frame_dir": "01_eXH1_dj1PVQ"}],
 "lesson_order_note": {"text": "...", "citations": [...]},
 "principles": [{"n": 1, "title": "Fiyatı market maker yapar; biz ayak izini takip ederiz", "text": "...", "citations": [...]}],   // §1
 "glossary": [GlossaryEntry],                                                                                                    // §2
 "steps": [{"id": "A0", "n": 0, "title": "Haftalık hazırlık", "text": "...", "citations": [...], "items": [Item]}],              // §3
 "decision_tree": {"root": "K0", "note": "...", "nodes": [DecisionNode]},                                                        // §4
 "checklists": [{"id": "5.1", "title": "Swing doğrulama", "items": [Item]}],                                                    // §5
 "mistakes": [{"n": 1, "mistake": "...", "correction": "...", "citations": [...]}],                                             // §6
 "voice": {"style": [Item], "phrases": [{"phrase": "...", "context": "...", "citations": [...]}], "tone_guide": {"text": "...", "citations": []}},  // §7
 "cases": {"items": [{"id": "V1", "case": "...", "teaches": "...", "citations": [...]}], "notes": [Item]},                      // §8
 "uncovered": {                                                                                                                  // §9
   "contradictions": [{"code": "Ç1", "topic": "...", "a": "...", "a_citations": [...], "b": "...", "b_citations": [...], "guidance": "...", "citations": [...]}],
   "minor_inconsistencies": [Item], "undefined": {"lead": "...", "items": [Item]}, "low_reliability": {"lead": "...", "items": [Item]}},
 "frames": ["frames/01_eXH1_dj1PVQ/01_0012.jpg", ...]          // = every cited frame = files in frames/ = manifest keys
}
```

- **Item**: `{"text": str, "citations": [Citation], "title"?: str, "items"?: [Item]}` — `title` is the bold lead-in
  (`**Model A (…):**`), `items` one nesting level.
- **GlossaryEntry**: `{"id": "kb:bias", "term": "Bias", "fields": [{"label": "Tanım", "text": "...", "citations": [...], "items"?: [Item]}], "related": ["kb:market-yapisi-uc-hal", ...], "related_raw": ["Market yapısı", ...], "contradictions": ["Ç1"]}`.
  Field labels are the KB's own (`Tanım`, `Tespit`, `Geçersizlik`, `İlgili`, …).
- **DecisionNode**: `{"id": "K3", "question": "Fiyat pre-dis aracında nerede?", "citations": [], "branches": [Branch]}`
- **Branch**: `{"text": full text, "condition": left of →, "outcome": right of → (without the jump), "next": "K4" | null, "citations": [...], "children": [Branch]}`

```json
{"condition": "Ara bölgede", "outcome": "Ana işlem yok; alarm kur.", "next": null,
 "citations": [{"lesson": "05", "minute": "08:24", "frame": "frames/05_r2qrLk6Bdao/05_0824.jpg", "resolved": "lookup"}],
 "children": [{"condition": "", "outcome": "Kullanıcı ara trendde işlem istiyorsa: LTF'de o yönde kırılım var mı?", "next": null, "children": [...]}]}
```

### frames/manifest.json

```json
{"count": 210, "max_width": 900, "method": "ffmpeg",
 "frames": {"frames/01_eXH1_dj1PVQ/01_0012.jpg": {"w": 900, "h": 572, "bytes": 57766, "lesson": "01", "method": "ffmpeg",
            "sha256": "…", "src": "mentor/docs/frames/01_eXH1_dj1PVQ/01_0012.jpg", "src_sha256": "…"}}}
```
`method`: `pil` (quality 70) if Pillow is importable, else `ffmpeg` (`-q:v 6`), else `copy`. Frames already ≤ 900 px
are copied. Unchanged frames are not re-encoded (keyed on the source sha256).

---

## research.json

```json
{"count": 19, "verdict_counts": {"edge": 4, "inconclusive": 2, "no_edge": 13}, "studies": [Study], "excluded": [{"path": "...", "reason": "..."}]}
```

**Study** (required: `id, title, date, question, method, data, N, result, ci, verdict, caveats, paths`)

| field | notes |
|---|---|
| `verdict` | `edge \| no_edge \| inconclusive` — about `claim` (the study's headline hypothesis). `kind` says what sort of edge: `directional \| calibration \| construction \| risk \| macro` (a calibration "edge" is not a trading edge; FVG "edge" is relative to placebo with negative absolute expectancy — see `caveats`) |
| `N` | int or null; `n_note` explains what N counts |
| `ci` | null or `{metric, est, lo, hi, unit, sample}` — copied from the report (± values converted to lo/hi) |
| `in_out_of_sample` | how IS/OOS was split (or that it was not) |
| `date` | UTC mtime date of the primary report |
| `paths` | report files (relative to ~/markets) |
| `quotes` | verbatim substrings of the report(s) backing the numbers — re-checked by `validate.py` |
| `ontology_nodes` | ontology node ids whose POI cites one of `paths` |

```json
{"id": "yas_pivots", "title": "Yas pivotları: NAS100 ilk temas tepkisi", "kind": "directional", "verdict": "no_edge", "N": 875,
 "ci": {"metric": "OOS dönüş oranı − placebo", "est": 2.4, "lo": -0.9, "hi": 5.4, "unit": "puan", "sample": "OOS"},
 "paths": ["research/yas_pivots/REPORT.md"], "ontology_nodes": ["revedge"], "date": "2026-11-30", "...": "..."}
```

---

## ledger.seed.json

```json
{"count": 24, "status_counts": {"corroborated": 5, "expired": 0, "open": 5, "refuted": 14}, "note": "...", "entries": [Entry]}
```

**Entry**: `{id, claim, instrument: [SYM], tf: [TF], refutation, status, evidence, evidence_links: [{study, path}], study_verdict, created, source: "seed"}`

- `status`: `open | corroborated | refuted | expired` — derived from the cited report only (`studies.LEDGER`).
- `refutation`: the result that would kill (or did kill) the claim.
- Decimal numbers in `evidence` are checked to occur in the cited report at build time.
- User-added entries are the Ledger view's business (localStorage); ids `L01…` are reserved for seeds.

```json
{"id": "L01", "claim": "Gann L4/U4 geri-girişi, MID'e stoptan (L/H) önce rastgele girişten daha sık ulaşır.",
 "refutation": "MID-önce oranı aynı TP/SL geometrili rastgele girişten yüksek değilse ve havuz E[R] ≤ 0 ise.",
 "status": "refuted", "study_verdict": "no_edge", "instrument": ["XAUUSD", "EURUSD", "BTCUSD", "DXY"], "tf": ["15m", "1h", "4h", "1D"],
 "evidence": "MID-önce çoğunlukla %39–46 vs rastgele %42–47; …", "evidence_links": [{"study": "gann_breaks", "path": "research/gann_breaks/REPORT.md"}],
 "created": "2026-10-22", "source": "seed"}
```

---

## state.json

Latest row per symbol × TF of `indicator_lab/journal/state_log.csv` (v3 logic, cTrader data, written by
`daily_log.py`); if the log is empty the pipeline computes the same rows via `daily_log.state()`.

```json
{"source": "indicator_lab/journal/state_log.csv", "indicator": "Mentor · Bias + Gann v3 (published logic, seed tv)",
 "missing": [], "fields_note": "...",
 "symbols": {"XAUUSD": {"symbol": "XAUUSD", "tv_symbol": "FUSIONMARKETS:XAUUSD", "as_of": "2026-11-20 21:00",
   "tfs": {"4h": {
     "tf": "4h", "bias_tf": "1D", "bar_utc": "2026-11-20 15:00", "close": 3535.12,
     "bias": "LONG", "lock": true, "stale": false, "bias_event": 0,
     "protected": 3120.78, "target": 5598.32, "range": {"q1": 3740.16, "mid": 4359.55, "q3": 4978.93},
     "pos": 0.167,
     "zone": {"in_zone": true, "side": "cheap", "stars": 2},
     "chart": {"trend": -1, "event": 0, "protected": 4148.65, "extreme": 3502.82, "last_event": {"utc": "2026-11-12 11:00", "code": -2}},
     "last_bias_event": null,
     "gann73": {"L4": 3620.27, "MID": 3831.62, "U4": 4042.97},
     "logged_utc": "2026-11-22 08:10", "log_date": "2026-11-22", "data_age_h": 34.2}}}}}
```

- `bias` `LONG | SHORT | none` on `bias_tf`; `lock` = target locked (≥50 % pullback rule); `stale` = no BOS/MSB for 2W bars.
- `protected` = hProt, `target` = hExt of the bias-TF swing; `range` = quarter lines of that swing.
- `pos` = price location inside the bias range (0 … 1). **Not a trade position** — there is no account data.
- `zone.side` `cheap | expensive | null`; `chart.*` = chart-TF structure (`trend` ±1; event codes as logged, ±1 / ±2).
- Times are UTC strings `YYYY-MM-DD HH:MM`; `data_age_h` = age of the newest H1 bar when logged.

---

## candles/&lt;SYM&gt;_&lt;TF&gt;.json  (compact JSON)

```json
{"symbol": "XAUUSD", "tf": "1D", "fields": ["t", "o", "h", "l", "c"], "t_unit": "unix seconds UTC, bar open (TV label)",
 "source": "cTrader Fusion bid H1 via indicator_lab/data.py (TV per-symbol NY session resampling)",
 "count": 600, "first": 1721858400, "last": 1795042800,
 "bars": [[1795042800, 3728.3, 3758.47, 3619.94, 3625.11], ...]}
```
1h = native cTrader H1; 4h/1D rebuilt with TradingView's per-symbol New York session (TV parity, see
`research/range_candles/D_feeds_sessions.md`). A possibly-forming last bar is dropped. Ascending `t`, no gaps filled.

---

## meta.json

```json
{"name": "popper and soros were friends", "schema_version": 1, "built_utc": "2026-12-04T20:40:00Z", "reproducible": false,
 "git": {"markets": {"commit": "…", "short": "86b0d4c", "date": "…", "subject": "…", "inputs_uncommitted": []}, "hub": null},
 "sources": {"mentor/ontology/ontology.json": "<sha256>", "...": "..."},
 "frame_sources": {"count": 210, "note": "per-frame source hashes in frames/manifest.json"},
 "outputs": {"graph.json": {"bytes": 123, "sha256": "…"}, "...": {}},
 "counts": {"graph": {...}, "kb": {...}, "research": {...}, "ledger": {...}, "state": {...}, "candles": {...}},
 "frame_method": "ffmpeg", "privacy": "..."}
```
`git.hub` is null until the hub has its own repository. `validate.py` re-hashes `sources` and `outputs`, so a stale
`meta.json` fails validation.

---

## Rebuild / extend

- `python3 pipeline/run.py` — bake + validate (stdlib only; ffmpeg optional for frame downscaling).
- New study: add a record to `pipeline/studies.py` (`STUDIES`) with verbatim `quotes`; optional ledger seed (`LEDGER`)
  and study→study link (`RESEARCH_LINKS`). The build refuses quotes or decimals not found in the report.
- New ontology link label: add it to `REL_MAP` in `build_graph.py` (the build fails on an unknown `rel` on purpose).
