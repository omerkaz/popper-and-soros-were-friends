#!/usr/bin/env python3
"""Validate site/data/* against SCHEMA.md. Prints every problem and exits 1 if any.

    python3 pipeline/validate.py
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import MARKETS, ONTOLOGY, OUT, SYMS, TFS, sha256  # noqa: E402

KINDS = {'supports', 'refutes', 'depends_on', 'derived_from', 'example_of'}
TYPES = {'concept', 'rule', 'finding', 'instrument', 'source'}
VERDICTS = {'edge', 'no_edge', 'inconclusive'}
STATUSES = {'open', 'corroborated', 'refuted', 'expired'}
FILES = ['graph.json', 'kb.json', 'research.json', 'ledger.seed.json', 'state.json', 'meta.json',
         'frames/manifest.json'] + [f'candles/{s}_{t}.json' for s in SYMS for t in TFS]
FORBIDDEN = [r'\.hermes', r'access_token', r'refresh_token', r'client_secret', r'ctidTraderAccountId', r'account_?id',
             r'\bbalance', r'password', r'/home/', r'api[_-]?key', r'\bequity\s*[:=]', r'\bmargin\s*[:=]']


class V:
    def __init__(self):
        self.errors = []

    def check(self, cond, msg):
        if not cond:
            self.errors.append(msg)
        return cond


def load(v, name):
    p = OUT / name
    if not v.check(p.exists(), f'{name}: missing'):
        return None
    raw = p.read_text(encoding='utf-8')
    try:
        obj = json.loads(raw)
    except Exception as e:
        v.check(False, f'{name}: invalid JSON ({e})')
        return None
    compact = name.startswith('candles/')
    redump = (json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':')) if compact else
              json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=1)) + '\n'
    v.check(raw == redump, f'{name}: not in canonical sorted-key form (non-deterministic writer?)')
    v.check('NaN' not in raw and 'Infinity' not in raw, f'{name}: NaN/Infinity present')
    for pat in FORBIDDEN:
        m = re.search(pat, raw, flags=re.I)
        v.check(m is None, f'{name}: forbidden/private pattern {pat!r} near {raw[max(0, m.start() - 40):m.end() + 40]!r}'
                if m else '')
    return obj


def walk(o, fn, path='$'):
    if isinstance(o, dict):
        fn(o, path)
        for k, x in o.items():
            walk(x, fn, f'{path}.{k}')
    elif isinstance(o, list):
        for i, x in enumerate(o):
            walk(x, fn, f'{path}[{i}]')


def v_graph(v, g, research):
    if not g:
        return
    ids = set()
    for n in g['nodes']:
        for k in ('id', 'label', 'type', 'group', 'summary', 'sources'):
            v.check(k in n, f"graph node {n.get('id')}: missing {k}")
        v.check(n.get('type') in TYPES, f"graph node {n.get('id')}: bad type {n.get('type')}")
        v.check(isinstance(n.get('sources'), list), f"graph node {n.get('id')}: sources not a list")
        v.check(isinstance(n.get('summary'), str) and n['summary'].strip() != '', f"graph node {n.get('id')}: empty summary")
        v.check(n['id'] not in ids, f"graph: duplicate node id {n['id']}")
        ids.add(n['id'])
        for s in n.get('sources', []):
            if s.get('path'):
                v.check(s.get('exists', True) is False or (MARKETS / s['path']).exists(),
                        f"graph node {n['id']}: source path missing {s['path']}")
            if s.get('frame'):
                v.check((OUT / s['frame']).exists(), f"graph node {n['id']}: frame missing {s['frame']}")
    for e in g['edges']:
        v.check(e.get('kind') in KINDS, f'graph edge bad kind {e}')
        v.check(e.get('from') in ids, f"graph edge from unknown node {e.get('from')}")
        v.check(e.get('to') in ids, f"graph edge to unknown node {e.get('to')}")
        v.check(e.get('from') != e.get('to'), f'graph self-loop {e}')
    O = json.loads(ONTOLOGY.read_text())
    for s in O['sections']:
        for n in s['nodes']:
            v.check(n['id'] in ids, f"graph: ontology id {n['id']} not preserved")
    if research:
        for s in research['studies']:
            v.check('rs:' + s['id'] in ids, f"graph: study {s['id']} has no finding node")
            if s['verdict'] == 'no_edge':
                for nid in s['ontology_nodes']:
                    v.check(any(e['from'] == 'rs:' + s['id'] and e['to'] == nid and e['kind'] == 'refutes'
                                for e in g['edges']), f"graph: no_edge study {s['id']} -> {nid} not kind=refutes")
    c = g.get('counts', {})
    v.check(c.get('nodes') == len(g['nodes']) and c.get('edges') == len(g['edges']), 'graph: counts mismatch')


def v_kb(v, kb, manifest):
    if not kb:
        return
    cites = []

    def fn(o, path):
        if {'lesson', 'minute', 'frame'} <= set(o):
            cites.append((path, o))
    walk(kb, fn)
    v.check(len(cites) > 0, 'kb: no citations found')
    for path, c in cites:
        v.check(re.fullmatch(r'\d{2}', str(c['lesson'])) is not None, f'kb {path}: bad lesson {c["lesson"]}')
        v.check(re.fullmatch(r'\d{2}:\d{2}', str(c['minute'])) is not None, f'kb {path}: bad minute {c["minute"]}')
        ok = bool(c['frame']) and (OUT / c['frame']).is_file()
        v.check(ok, f'kb {path}: citation does not resolve to a frame file: {c}')
        if ok and manifest:
            v.check(c['frame'] in manifest['frames'], f'kb {path}: frame not in manifest {c["frame"]}')
    for k in ('glossary', 'steps', 'decision_tree', 'checklists', 'mistakes', 'voice', 'cases', 'uncovered', 'frames'):
        v.check(k in kb, f'kb: missing section {k}')
    for g in kb.get('glossary', []):
        v.check(g['id'].startswith('kb:') and g['term'] and g['fields'], f"kb glossary entry malformed: {g.get('id')}")
    t = kb.get('decision_tree', {})
    nids = [n['id'] for n in t.get('nodes', [])]
    v.check(nids == [f'K{i}' for i in range(9)], f'kb decision tree nodes {nids} != K0..K8')

    def nx(o, path):
        if 'next' in o and o['next'] is not None:
            v.check(o['next'] in nids, f'kb {path}: next -> unknown node {o["next"]}')
    walk(t, nx)
    v.check(len(kb.get('mistakes', [])) > 0 and len(kb.get('checklists', [])) > 0, 'kb: empty mistakes/checklists')
    if manifest:
        files = {p.relative_to(OUT).as_posix() for p in (OUT / 'frames').rglob('*.jpg')}
        v.check(set(kb['frames']) == set(manifest['frames']) == files,
                f'kb/manifest/disk frame sets differ: kb {len(kb["frames"])}, manifest {len(manifest["frames"])}, disk {len(files)}')
        used = {c['frame'] for _, c in cites}
        v.check(used == set(kb['frames']), f'kb: frames list != cited frames ({len(used)} cited)')
        for fr, m in manifest['frames'].items():
            v.check(0 < m['w'] <= manifest['max_width'], f'frame {fr}: width {m["w"]} > {manifest["max_width"]}')
            p = OUT / fr
            if p.exists():
                v.check(sha256(p) == m['sha256'], f'frame {fr}: sha256 mismatch')


def v_research(v, r):
    if not r:
        return
    req = ('id', 'title', 'date', 'question', 'method', 'data', 'N', 'result', 'ci', 'verdict', 'caveats', 'paths')
    ids = set()
    for s in r['studies']:
        for k in req:
            v.check(k in s, f"research {s.get('id')}: missing {k}")
        v.check(s.get('verdict') in VERDICTS, f"research {s.get('id')}: bad verdict {s.get('verdict')}")
        v.check(re.fullmatch(r'\d{4}-\d{2}-\d{2}', s.get('date', '')) is not None, f"research {s['id']}: bad date")
        v.check(s['N'] is None or isinstance(s['N'], int), f"research {s['id']}: N must be int or null")
        if s.get('ci'):
            ci = s['ci']
            v.check(all(k in ci for k in ('est', 'lo', 'hi', 'unit', 'metric')), f"research {s['id']}: ci fields")
            v.check(ci['lo'] <= ci['est'] <= ci['hi'], f"research {s['id']}: ci not ordered {ci}")
        txt = ''
        for p in s['paths']:
            ok = v.check((MARKETS / p).exists(), f"research {s['id']}: path missing {p}")
            if ok:
                txt += (MARKETS / p).read_text(encoding='utf-8')
        for q in s.get('quotes', []):
            v.check(q in txt, f"research {s['id']}: quote not verbatim in report: {q[:70]!r}")
        v.check(s['id'] not in ids, f"research duplicate id {s['id']}")
        ids.add(s['id'])
    v.check(r['count'] == len(r['studies']), 'research: count mismatch')
    return ids


def v_ledger(v, led, study_ids):
    if not led:
        return
    ids = set()
    for e in led['entries']:
        for k in ('id', 'claim', 'instrument', 'tf', 'refutation', 'status', 'evidence', 'evidence_links'):
            v.check(k in e and e[k] not in ('', None, []), f"ledger {e.get('id')}: missing {k}")
        v.check(e.get('status') in STATUSES, f"ledger {e.get('id')}: bad status")
        for l in e.get('evidence_links', []):
            v.check(l['study'] in (study_ids or set()), f"ledger {e['id']}: unknown study {l['study']}")
            v.check((MARKETS / l['path']).exists(), f"ledger {e['id']}: path missing {l['path']}")
        v.check(e['id'] not in ids, f"ledger duplicate id {e['id']}")
        ids.add(e['id'])


def v_state(v, st):
    if not st:
        return
    for s in SYMS:
        if not v.check(s in st['symbols'], f'state: symbol {s} missing'):
            continue
        for tf in TFS:
            x = st['symbols'][s]['tfs'].get(tf)
            if not v.check(x is not None, f'state: {s} {tf} missing'):
                continue
            for k in ('bias', 'lock', 'zone', 'protected', 'target', 'pos', 'gann73', 'bar_utc', 'logged_utc', 'close'):
                v.check(k in x, f'state {s} {tf}: missing {k}')
            v.check(x.get('bias') in ('LONG', 'SHORT', 'none'), f'state {s} {tf}: bad bias {x.get("bias")}')
            v.check(set(x.get('gann73', {})) == {'L4', 'MID', 'U4'}, f'state {s} {tf}: gann73 keys')
            g = x.get('gann73', {})
            if all(isinstance(g.get(k), (int, float)) for k in ('L4', 'MID', 'U4')):
                v.check(g['L4'] < g['MID'] < g['U4'], f'state {s} {tf}: gann73 not ordered {g}')


def v_candles(v):
    for s in SYMS:
        for tf in TFS:
            name = f'candles/{s}_{tf}.json'
            c = load(v, name)
            if not c:
                continue
            b = c['bars']
            v.check(100 <= len(b) <= 600 and c['count'] == len(b), f'{name}: bar count {len(b)}')
            prev = None
            for row in b:
                if not v.check(len(row) == 5 and all(isinstance(x, (int, float)) for x in row), f'{name}: bad row {row}'):
                    break
                t, o, h, l, cl = row
                v.check(h >= max(o, cl) - 1e-9 and l <= min(o, cl) + 1e-9, f'{name}: OHLC inconsistent at {t}')
                if prev is not None:
                    v.check(t > prev, f'{name}: time not increasing at {t}')
                prev = t
            v.check(c['first'] == b[0][0] and c['last'] == b[-1][0], f'{name}: first/last mismatch')


def v_meta(v, m):
    if not m:
        return
    for k in ('built_utc', 'git', 'sources', 'outputs', 'counts'):
        v.check(k in m, f'meta: missing {k}')
    for p, h in m.get('sources', {}).items():
        f = MARKETS / p
        v.check(f.exists() and sha256(f) == h, f'meta: source hash stale/missing for {p}')
    for p, o in m.get('outputs', {}).items():
        f = OUT / p
        v.check(f.exists() and sha256(f) == o['sha256'], f'meta: output hash stale for {p}')


def run():
    v = V()
    data = {n: load(v, n) for n in FILES if not n.startswith('candles/')}
    v_graph(v, data['graph.json'], data['research.json'])
    v_kb(v, data['kb.json'], data['frames/manifest.json'])
    ids = v_research(v, data['research.json'])
    v_ledger(v, data['ledger.seed.json'], ids)
    v_state(v, data['state.json'])
    v_candles(v)
    v_meta(v, data['meta.json'])
    v.check((OUT / 'SCHEMA.md').exists(), 'SCHEMA.md missing')
    if v.errors:
        print(f'VALIDATION FAILED: {len(v.errors)} problem(s)', file=sys.stderr)
        for e in v.errors:
            print('  -', e, file=sys.stderr)
    else:
        g = data['graph.json']['counts']
        kb = data['kb.json']
        ncite = []
        walk(kb, lambda o, p: ncite.append(1) if {'lesson', 'minute', 'frame'} <= set(o) else None)
        print(f"validate OK: graph {g['nodes']} nodes / {g['edges']} edges; kb {len(ncite)} citations -> "
              f"{len(kb['frames'])} frames; research {data['research.json']['count']}; "
              f"ledger {data['ledger.seed.json']['count']}; state {len(data['state.json']['symbols'])} symbols; "
              f"candles {len(SYMS) * len(TFS)} files")
    return v.errors


if __name__ == '__main__':
    sys.exit(1 if run() else 0)
