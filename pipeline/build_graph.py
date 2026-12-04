"""ontology.json + kb.json glossary + research.json -> site/data/graph.json.

Edges are only emitted from explicit references:
  ontology  : node.links (kind mapped from the Turkish `rel`, original label kept in `rel`)
  ontology  : node.poi path -> source node (derived_from); poi path of a study -> finding edge
              (finding -> claim: refutes if verdict no_edge, supports if edge, derived_from if inconclusive)
  kb        : glossary "İlgili:" cross references (depends_on, rel "İlgili"); every glossary node derived_from the KB source
  research  : finding derived_from its report source(s); finding depends_on each instrument it used;
              curated study->study references (studies.RESEARCH_LINKS) whose quote must occur in the FROM report
"""
import json

from common import MARKETS, ONTOLOGY, load_out, read_text, rel, write_json, KB_MD
from studies import EXTRA_SOURCES, RESEARCH_LINKS

KINDS = {'supports', 'refutes', 'depends_on', 'derived_from', 'example_of'}
TYPES = {'concept', 'rule', 'finding', 'instrument', 'source'}

# rel -> (kind, flip).  flip=True means the edge is written to -> from (e.g. "w3 içerir fib" == fib example_of w3)
REL_MAP = {
    'ölçülür': ('derived_from', True),
    'besler': ('supports', False),
    'içerir': ('example_of', True),
    'fiyatı değiştirir': ('depends_on', True),
    'özel formu': ('example_of', True),
    'zemini kurar': ('depends_on', True),
    'faizi belirler': ('depends_on', True),
    'akış': ('supports', False),
    'arar': ('depends_on', True),
    'ölçülebilir hali': ('example_of', True),
    'büyütür': ('supports', False),
    'coşku/panik': ('supports', False),
    'oynaklık üretir': ('supports', False),
    'ufuklar': ('supports', False),
    'durumu belirler': ('depends_on', True),
    'sakin↔oynak ekseni': ('depends_on', True),
    'stop ölçeği': ('depends_on', True),
    'dengede dönüş beklenir': ('supports', False),
    'ölçek yanlış': ('derived_from', True),
    'tepki var, yön yok': ('refutes', False),
    'delip döner': ('supports', False),
    'alt türü': ('example_of', True),
    'katkı yok': ('example_of', False),
    'çekim yok': ('example_of', False),
    'yeniden fiyatlar': ('supports', False),
    'sıçrama': ('supports', False),
    'maliyet/getiri': ('depends_on', True),
    'sınadı': ('derived_from', True),
    '4s hücresi': ('example_of', True),
    'AUDNZD tezi': ('example_of', True),
    'koşul': ('depends_on', False),
    'sıradaki test': ('derived_from', True),
}
KIND_TO_TYPE = {'iddia': 'finding', 'kural': 'rule'}
VERDICT_KIND = {'no_edge': 'refutes', 'edge': 'supports', 'inconclusive': 'derived_from'}


def build():
    O = json.loads(read_text(ONTOLOGY))
    kb = load_out('kb.json')
    research = load_out('research.json')
    nodes, edges = {}, []
    sources_meta = {}

    def add_node(n):
        assert n['type'] in TYPES, n
        if n['id'] in nodes:
            raise SystemExit(f"[graph] duplicate node id {n['id']}")
        nodes[n['id']] = n

    def add_edge(a, b, kind, origin, rel_=None, evidence=None):
        assert kind in KINDS
        e = {'from': a, 'to': b, 'kind': kind, 'origin': origin}
        if rel_:
            e['rel'] = rel_
        if evidence:
            e['evidence'] = evidence
        edges.append(e)

    def src_node(path, label=None, url=None):
        sid = 'src:' + (path or url or '')
        if sid not in nodes:
            exists = bool(path) and (MARKETS / path).exists()
            add_node(dict(id=sid, label=label or path or url, type='source', group='source',
                          summary=(path or url), sources=[dict(label=label or path or url, path=path, url=url,
                                                               exists=exists)]))
            sources_meta[sid] = exists
        return sid

    # --- ontology -----------------------------------------------------------------------------------------------
    study_by_path = {}
    for s in research['studies']:
        for p in s['paths']:
            study_by_path.setdefault(p, []).append(s)
    for sec in O['sections']:
        for n in sec['nodes']:
            srcs = [dict(label=p['t'], path=p.get('p'), url=p.get('u')) for p in n.get('poi', [])]
            node = dict(id=n['id'], label=n['name'], type=KIND_TO_TYPE.get(n['kind'], 'concept'), group=sec['id'],
                        group_label=sec['title'], summary=n['body'], sources=srcs, origin='ontology',
                        ontology_kind=n['kind'])
            for k in ('status', 'falsifier', 'evidence'):
                if n.get(k):
                    node[k] = n[k]
            add_node(node)
    for sec in O['sections']:
        for n in sec['nodes']:
            for l in n.get('links', []):
                kind, flip = REL_MAP[l['rel']]       # KeyError = new rel label -> extend REL_MAP deliberately
                a, b = (l['to'], n['id']) if flip else (n['id'], l['to'])
                add_edge(a, b, kind, 'ontology', l['rel'])
            for p in n.get('poi', []):
                if p.get('p') in ('mentor/docs/MENTOR_KNOWLEDGE_BASE.md',):
                    sid = src_node(p['p'], p['t'])
                elif p.get('p') in study_by_path:
                    continue        # handled through the finding node below
                else:
                    sid = src_node(p.get('p'), p['t'], p.get('u'))
                add_edge(n['id'], sid, 'derived_from', 'ontology.poi', p['t'])

    # --- KB glossary ---------------------------------------------------------------------------------------------
    kb_src = src_node(rel(KB_MD), 'Mentor bilgi tabanı (Ahmet Eker dersleri)')
    for g in kb['glossary']:
        tanim = next((f for f in g['fields'] if f['label'] in ('Tanım', 'Derslerde söylenen', 'Genel ilke')), None)
        summary = tanim['text'] if tanim and tanim['text'] else ''
        if not summary:
            for f in g['fields']:
                summary = f['text'] or ' '.join(i['text'] for i in f.get('items', []))
                if summary:
                    summary = (f['label'] + ': ' if f['label'] else '') + summary
                    break
        cites = []

        def collect(o):
            for c in o.get('citations', []):
                k = dict(lesson=c['lesson'], minute=c['minute'], frame=c['frame'])
                if k not in cites:
                    cites.append(k)
            for i in o.get('items', []):
                collect(i)
        for f in g['fields']:
            collect(f)
        add_node(dict(id=g['id'], label=g['term'], type='concept', group='kb-glossary', group_label='Mentor sözlüğü',
                      summary=summary, sources=[dict(label='KB §2 · ' + g['term'], path=rel(KB_MD))] +
                      [dict(label=f"Ders {c['lesson']} · {c['minute']}", frame=c['frame'], lesson=c['lesson'],
                            minute=c['minute']) for c in cites],
                      origin='kb', contradictions=g['contradictions']))
        add_edge(g['id'], kb_src, 'derived_from', 'kb')
    for g in kb['glossary']:
        for r in g['related']:
            add_edge(g['id'], r, 'depends_on', 'kb.related', 'İlgili')

    # --- research findings -------------------------------------------------------------------------------------
    instruments = set()
    for s in research['studies']:
        rid = 'rs:' + s['id']
        add_node(dict(id=rid, label=s['title'], type='finding', group='research', group_label='Araştırma bulguları',
                      summary=s['result'], verdict=s['verdict'], claim=s['claim'], N=s['N'], ci=s['ci'],
                      in_out_of_sample=s['in_out_of_sample'], study=s['id'], origin='research',
                      sources=[dict(label=p, path=p) for p in s['paths']]))
        for p in s['paths']:
            add_edge(rid, src_node(p, p), 'derived_from', 'research.path')
        for node_id in s['ontology_nodes']:
            add_edge(rid, node_id, VERDICT_KIND[s['verdict']], 'ontology.poi',
                     evidence=f"{node_id} POI cites {', '.join(p for p in s['paths'])}")
        instruments.update(s['instruments'])
        for sym in s['instruments']:
            add_edge(rid, 'inst:' + sym, 'depends_on', 'research.data')
    for sym in sorted(instruments):
        add_node(dict(id='inst:' + sym, label=sym, type='instrument', group='instrument', group_label='Enstrümanlar',
                      summary=f'{sym}: araştırmalarda kullanılan enstrüman.', sources=[], origin='research'))
    for path, label in EXTRA_SOURCES:
        src_node(path, label)

    # research <-> research: curated explicit references, quote verified against the FROM report
    for a, b, kind, quote in RESEARCH_LINKS:
        sa = next(s for s in research['studies'] if s['id'] == a)
        txt = '\n'.join(read_text(MARKETS / p) for p in sa['paths'])
        if quote not in txt:
            raise SystemExit(f'[graph] research link {a}->{b}: quote not found: {quote!r}')
        add_edge('rs:' + a, 'rs:' + b, kind, 'research.mention', evidence=quote)

    # dedupe identical edges (same from/to/kind/origin/rel)
    seen, uniq = set(), []
    for e in edges:
        k = (e['from'], e['to'], e['kind'], e['origin'], e.get('rel'))
        if k not in seen:
            seen.add(k)
            uniq.append(e)
    uniq.sort(key=lambda e: (e['from'], e['to'], e['kind'], e['origin'], e.get('rel') or ''))
    missing = [e for e in uniq if e['from'] not in nodes or e['to'] not in nodes]
    if missing:
        raise SystemExit(f'[graph] edges with unknown endpoints: {missing[:5]}')
    node_list = sorted(nodes.values(), key=lambda n: n['id'])
    by_type = {t: sum(1 for n in node_list if n['type'] == t) for t in sorted(TYPES)}
    by_kind = {k: sum(1 for e in uniq if e['kind'] == k) for k in sorted(KINDS)}
    write_json('graph.json', dict(nodes=node_list, edges=uniq, counts=dict(nodes=len(node_list), edges=len(uniq),
                                                                          by_type=by_type, by_kind=by_kind),
                                  ontology=dict(title=O['title'], version=O['version'], principle=O['principle'],
                                                statuses=O['statuses'])))
    return dict(nodes=len(node_list), edges=len(uniq), by_type=by_type, by_kind=by_kind)


if __name__ == '__main__':
    print(build())
