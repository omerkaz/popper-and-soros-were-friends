"""studies.py registry -> site/data/research.json + site/data/ledger.seed.json.

Fails loudly if a registry quote is not a verbatim substring of its report, or if a decimal number used in a
result/evidence string does not occur in the cited report text (guards against invented numbers).
"""
import datetime as dt
import json
import re

from common import MARKETS, ONTOLOGY, read_text, use, write_json
from studies import LEDGER, STUDIES

VERDICTS = {'edge', 'no_edge', 'inconclusive'}
STATUSES = {'open', 'corroborated', 'refuted', 'expired'}
DEC = re.compile(r'\d+\.\d+')


def _n(s):
    return s.replace('−', '-').replace('\u2009', ' ')


def report_text(paths):
    return '\n'.join(read_text(MARKETS / p) for p in paths)


def check_numbers(label, text, src):
    srcn = _n(src)
    bad = [x for x in DEC.findall(_n(text)) if x not in srcn]
    if bad:
        raise SystemExit(f'[research] {label}: numbers not found in cited report(s): {bad}')


def ontology_poi_index():
    O = json.loads(read_text(ONTOLOGY))
    idx = {}
    for s in O['sections']:
        for n in s['nodes']:
            for p in n.get('poi', []):
                if 'p' in p:
                    idx.setdefault(p['p'], []).append(n['id'])
    return idx


def build():
    poi = ontology_poi_index()
    studies, by_id = [], {}
    for s in STUDIES:
        assert s['verdict'] in VERDICTS, s['id']
        for p in s['paths']:
            if not (MARKETS / p).exists():
                raise SystemExit(f"[research] {s['id']}: missing path {p}")
        src = report_text(s['paths'])
        for q in s['quotes']:
            if q not in src:
                raise SystemExit(f"[research] {s['id']}: quote not found verbatim in report: {q[:80]!r}")
        check_numbers(s['id'], s['result'], src)
        first = use(MARKETS / s['paths'][0])
        date = dt.datetime.fromtimestamp(first.stat().st_mtime, dt.timezone.utc).strftime('%Y-%m-%d')
        nodes = sorted({n for p in s['paths'] for n in poi.get(p, [])})
        rec = dict(id=s['id'], title=s['title'], date=date, kind=s['kind'], claim=s['claim'], question=s['question'],
                   method=s['method'], data=s['data'], instruments=s['instruments'], tfs=s['tfs'], N=s['n'],
                   n_note=s['n_note'], result=s['result'], ci=s['ci'], in_out_of_sample=s['is_oos'],
                   verdict=s['verdict'], caveats=s['caveats'], paths=s['paths'], quotes=s['quotes'],
                   ontology_nodes=nodes)
        studies.append(rec)
        by_id[s['id']] = rec
    counts = {v: sum(1 for s in studies if s['verdict'] == v) for v in sorted(VERDICTS)}
    write_json('research.json', dict(count=len(studies), verdict_counts=counts, studies=studies,
                                     excluded=[dict(path='research/audit_2026-10/REPORT.md',
                                                    reason='own-account audit (account data) — never published'),
                                               dict(path='research/prop_firms/',
                                                    reason='industry notes, not a falsification test')]))

    entries = []
    for e in LEDGER:
        assert e['status'] in STATUSES, e['id']
        st = by_id[e['study']]
        check_numbers(e['id'], e['evidence'], report_text(st['paths']))
        entries.append(dict(id=e['id'], claim=e['claim'], instrument=e['instrument'], tf=e['tf'],
                            refutation=e['refutation'], status=e['status'], evidence=e['evidence'],
                            evidence_links=[dict(study=st['id'], path=p) for p in st['paths']],
                            study_verdict=st['verdict'], created=st['date'], source='seed'))
    sc = {k: sum(1 for x in entries if x['status'] == k) for k in sorted(STATUSES)}
    write_json('ledger.seed.json', dict(count=len(entries), status_counts=sc, entries=entries,
                                        note='Seed conjectures derived only from the cited reports. '
                                             'User entries live in localStorage; export merges with these ids.'))
    return dict(studies=len(studies), verdicts=counts, ledger=len(entries), statuses=sc)


if __name__ == '__main__':
    print(build())
