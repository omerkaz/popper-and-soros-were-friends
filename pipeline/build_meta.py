"""site/data/meta.json: build time, git info, source hashes, output hashes and counts.

built_utc is the wall clock unless SOURCE_DATE_EPOCH is set (then fully reproducible). Every other data file is a
pure function of the inputs.
"""
import datetime as dt
import os
import subprocess

from common import HUB, INPUTS, MARKETS, OUT, load_out, sha256, write_json


def git(cwd, *args):
    try:
        r = subprocess.run(['git', *args], cwd=cwd, capture_output=True, text=True, timeout=30)
        return r.stdout.strip() if r.returncode == 0 else None
    except Exception:
        return None


def git_info(path, inputs=None):
    top = git(path, 'rev-parse', '--show-toplevel')
    if not top or os.path.realpath(top) != os.path.realpath(path):
        return None                      # not its own repo (e.g. hub/ untracked inside ~/markets)
    head = git(path, 'rev-parse', 'HEAD')
    if not head:
        return None
    info = dict(commit=head, short=head[:7], date=git(path, 'log', '-1', '--format=%cI'),
                subject=git(path, 'log', '-1', '--format=%s'))
    if inputs:
        st = git(path, 'status', '--porcelain', '--', *inputs) or ''
        info['inputs_uncommitted'] = sorted(l[3:] for l in st.splitlines())
    return info


def build(stats):
    epoch = os.environ.get('SOURCE_DATE_EPOCH')
    now = dt.datetime.fromtimestamp(int(epoch), dt.timezone.utc) if epoch else dt.datetime.now(dt.timezone.utc)
    inputs = sorted(INPUTS)
    frame_inputs = [p for p in inputs if p.startswith('mentor/docs/frames/')]
    other_inputs = [p for p in inputs if p not in frame_inputs]
    src_hashes = {p: sha256(MARKETS / p) for p in other_inputs}
    outputs = {}
    for p in sorted(OUT.rglob('*.json')):
        r = p.relative_to(OUT).as_posix()
        if r in ('meta.json',) or r.endswith('.tmp'):
            continue
        outputs[r] = dict(bytes=p.stat().st_size, sha256=sha256(p))
    g = load_out('graph.json')['counts']
    res = load_out('research.json')
    led = load_out('ledger.seed.json')
    kb = load_out('kb.json')
    counts = dict(
        graph=g,
        research=dict(studies=res['count'], verdicts=res['verdict_counts']),
        ledger=dict(entries=led['count'], statuses=led['status_counts']),
        kb=dict(glossary=len(kb['glossary']), principles=len(kb['principles']), steps=len(kb['steps']),
                decision_nodes=len(kb['decision_tree']['nodes']), checklists=len(kb['checklists']),
                checklist_items=sum(len(c['items']) for c in kb['checklists']), mistakes=len(kb['mistakes']),
                phrases=len(kb['voice']['phrases']), cases=len(kb['cases']['items']),
                contradictions=len(kb['uncovered']['contradictions']), frames=len(kb['frames'])),
        state=stats.get('state'), candles={k: v['count'] for k, v in (stats.get('candles') or {}).items()},
    )
    meta = dict(
        name='popper and soros were friends', schema_version=1,
        built_utc=now.strftime('%Y-%m-%dT%H:%M:%SZ'), reproducible=bool(epoch),
        git=dict(markets=git_info(MARKETS, other_inputs), hub=git_info(HUB)),
        sources=src_hashes, frame_sources=dict(count=len(frame_inputs),
                                               note='per-frame source hashes in frames/manifest.json'),
        outputs=outputs, counts=counts, frame_method=stats.get('frame_method'),
        privacy='Public research data only: no account identifiers, money or trade-position data, credentials or agent config.',
    )
    write_json('meta.json', meta)
    return counts
