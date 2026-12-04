#!/usr/bin/env python3
"""build.py — orchestrator for the 'popper and soros were friends' hub.

    python3 build.py                 # run pipeline, check, write inventory
    python3 build.py --skip-pipeline # only check + inventory (e.g. after editing a view)
    python3 build.py --keep-going    # don't stop on a failing pipeline step
    python3 build.py --serve [PORT]  # build, then serve site/ on http://127.0.0.1:PORT (default 8000)

Steps (each a falsifiable check — the build fails loudly instead of shipping something wrong):
  1. pipeline   run pipeline/main.py, else pipeline/NN_*.py sorted, else pipeline/*.py that have a
                __main__ guard (sorted; helper libs skipped)  [module B]
  2. data       every data/*.json parses; report which contract files are missing
  3. privacy    no object key in data/ looks like account/position/balance data (public site)
  4. views      list view modules; missing ones fall back to the shell placeholder
  5. inventory  write site/js/build.js (time, commit, file list) + site/.nojekyll

Stdlib only. No network.
"""
from __future__ import annotations

import argparse
import datetime as dt
import functools
import http.server
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
DATA = SITE / "data"
PIPE = ROOT / "pipeline"
MARKETS = ROOT.parent

CONTRACT_DATA = ["graph", "kb", "research", "ledger.seed", "state", "meta"]  # + candles/<SYM>_<TF>
VIEWS = ["atlas", "ledger", "loop", "method", "about"]
# keys that would mean account data leaked into a public site
FORBIDDEN_KEYS = {
    "balance", "equity", "margin", "free_margin", "account", "account_id", "accountid", "account_number",
    "position_id", "positionid", "volume_lots", "login", "password", "api_key", "access_token", "refresh_token",
}
INVENTORY_EXT = {".js", ".css", ".json", ".html", ".md"}  # images/fonts are not probed, keep build.js small


def log(tag: str, msg: str) -> None:
    print(f"  {tag:<9} {msg}")


def pipeline_steps() -> list[Path]:
    if not PIPE.is_dir():
        return []
    main = PIPE / "main.py"
    if main.exists():
        return [main]
    numbered = sorted(p for p in PIPE.glob("*.py") if re.match(r"\d\d_", p.name))
    if numbered:
        return numbered
    # fallback: only scripts with a __main__ guard (skips helper libs like common.py)
    return sorted(
        p for p in PIPE.glob("*.py")
        if not p.name.startswith("_") and "__main__" in p.read_text(encoding="utf-8", errors="ignore")
    )


def run_pipeline(keep_going: bool) -> bool:
    steps = pipeline_steps()
    if not steps:
        log("pipeline", "pipeline/ yok — veri adımı atlandı (shell yine çalışır)")
        return True
    env = dict(os.environ, HUB_ROOT=str(ROOT), HUB_SITE=str(SITE), HUB_DATA=str(DATA), MARKETS_ROOT=str(MARKETS))
    ok = True
    for step in steps:
        rel = step.relative_to(ROOT)
        t0 = dt.datetime.now()
        r = subprocess.run([sys.executable, str(step)], cwd=ROOT, env=env)
        secs = (dt.datetime.now() - t0).total_seconds()
        if r.returncode == 0:
            log("pipeline", f"{rel}  ok  ({secs:.1f}s)")
        else:
            log("pipeline", f"{rel}  FAILED (exit {r.returncode})")
            ok = False
            if not keep_going:
                return False
    return ok


def walk_keys(obj, path="$"):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield str(k), f"{path}.{k}"
            yield from walk_keys(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj[:5000]):
            yield from walk_keys(v, f"{path}[{i}]")


def check_data() -> tuple[bool, list[str]]:
    ok = True
    problems: list[str] = []
    if not DATA.is_dir():
        log("data", "site/data/ yok — görünümler boş durum gösterecek")
        return True, problems
    files = sorted(DATA.rglob("*.json"))
    for f in files:
        rel = f.relative_to(SITE)
        try:
            obj = json.loads(f.read_text(encoding="utf-8"))
        except Exception as e:  # noqa: BLE001
            problems.append(f"{rel}: JSON parse error: {e}")
            ok = False
            continue
        for key, where in walk_keys(obj):
            if key.lower() in FORBIDDEN_KEYS:
                problems.append(f"{rel}: forbidden key '{key}' at {where} (account data must not be published)")
                ok = False
                break
    present = {f.relative_to(DATA).as_posix()[:-5] for f in files}
    missing = [d for d in CONTRACT_DATA if d not in present]
    candles = sorted(p for p in present if p.startswith("candles/"))
    log("data", f"{len(files)} json · contract eksik: {', '.join(missing) if missing else 'yok'} · candles: {len(candles)}")
    return ok, problems


def check_views() -> list[str]:
    have = [v for v in VIEWS if (SITE / "views" / f"{v}.js").exists()]
    stub = [v for v in VIEWS if v not in have]
    log("views", f"mevcut: {', '.join(have) or '—'} · yer tutucu: {', '.join(stub) or '—'}")
    return have


def git_commit() -> str | None:
    try:
        r = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True, timeout=5)
        if r.returncode != 0:
            return None
        dirty = subprocess.run(["git", "status", "--porcelain", "--", "."], cwd=ROOT, capture_output=True, text=True, timeout=5)
        return r.stdout.strip() + ("+" if dirty.stdout.strip() else "")
    except Exception:  # noqa: BLE001
        return None


def write_inventory(views: list[str]) -> None:
    files = sorted(
        p.relative_to(SITE).as_posix()
        for p in SITE.rglob("*")
        if p.is_file() and p.suffix in INVENTORY_EXT and not p.name.startswith(".")
        and p.relative_to(SITE).as_posix() != "js/build.js"
    )
    build = {
        "time": dt.datetime.now(dt.timezone.utc).astimezone().isoformat(timespec="seconds"),
        "commit": git_commit(),
        "files": files + ["js/build.js"],
        "views": views,
        "data": [f for f in files if f.startswith("data/")],
    }
    (SITE / "js" / "build.js").write_text(
        "// Generated by build.py — do not edit by hand.\n"
        f"export const BUILD = {json.dumps(build, ensure_ascii=False, indent=1)};\n",
        encoding="utf-8",
    )
    (SITE / ".nojekyll").write_text("", encoding="utf-8")
    log("inventory", f"js/build.js · {len(files) + 1} dosya · commit {build['commit'] or '—'}")


def serve(port: int) -> None:
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(SITE))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
        print(f"\n  serving   http://127.0.0.1:{port}/  (Ctrl-C to stop)")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--skip-pipeline", action="store_true")
    ap.add_argument("--keep-going", action="store_true")
    ap.add_argument("--serve", nargs="?", const=8000, type=int, metavar="PORT")
    a = ap.parse_args()

    print("popper and soros were friends — build")
    if not (SITE / "index.html").exists():
        print("  site/index.html missing — shell (module A) not in place", file=sys.stderr)
        return 2
    DATA.mkdir(parents=True, exist_ok=True)

    if not a.skip_pipeline and not run_pipeline(a.keep_going) and not a.keep_going:
        print("  build stopped: pipeline failed", file=sys.stderr)
        return 1

    ok, problems = check_data()
    for p in problems:
        log("REFUTED", p)
    if not ok:
        print("  build stopped: data check failed (fix the pipeline output, do not publish)", file=sys.stderr)
        return 1

    write_inventory(check_views())
    print("  done      python3 -m http.server -d site  →  http://localhost:8000/")
    if a.serve:
        serve(a.serve)
    return 0


if __name__ == "__main__":
    sys.exit(main())
