#!/usr/bin/env python3
"""Bake every site/data/*.json file, then validate.  Called by build.py:

    from pipeline import run; run.main()        # or:  python3 pipeline/run.py [--no-validate]

Exit status != 0 on any build or validation error.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import build_graph  # noqa: E402
import build_kb  # noqa: E402
import build_meta  # noqa: E402
import build_research  # noqa: E402
import build_state  # noqa: E402
import validate  # noqa: E402


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    stats = {}
    k = build_kb.build()
    if k['unresolved_citations']:
        raise SystemExit(f"[kb] unresolved citations: {k['unresolved_citations']}")
    if k['unresolved_related']:
        print('[kb] warning: unresolved İlgili references:', k['unresolved_related'])
    stats['frame_method'] = k['frame_method']
    print(f"kb: {len(k['kb']['glossary'])} glossary, {k['frames']} frames ({k['frame_method']})")
    stats['research'] = build_research.build()
    print('research:', stats['research'])
    stats['graph'] = build_graph.build()
    print('graph:', stats['graph'])
    st = build_state.build()
    stats.update(st)
    print('state:', st['state'], '| candles:', len(st['candles']), 'files')
    counts = build_meta.build(stats)
    print('meta: written')
    if '--no-validate' not in argv:
        errs = validate.run()
        if errs:
            raise SystemExit(1)
    return counts


if __name__ == '__main__':
    c = main()
    print(json.dumps(c, ensure_ascii=False, indent=1, sort_keys=True))
