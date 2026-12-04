"""MENTOR_KNOWLEDGE_BASE.md -> site/data/kb.json + site/data/frames/ (referenced frames only) + frames/manifest.json.

Every citation `[LL·mm:ss · frames/<dir>/<file>.jpg]` is parsed into {lesson, minute, frame, resolved}.
Short decision-tree citations `[LL·mm:ss]` are resolved via the full citations with the same lesson+timestamp
(the KB says so under §4); if none exists, the nearest frame on disk in that lesson is used (resolved='nearest').
"""
import re
import shutil
import struct
import subprocess
from pathlib import Path

from common import FRAMES_SRC, KB_MD, OUT, norm, read_text, rel, sha256, slug, use, write_json

FULL = re.compile(r'`?\[(\d{2})·(\d{2}:\d{2}) · (frames/[^\]\s]+?\.jpg)\]`?')
SHORT = re.compile(r'\[(\d{2})·(\d{2}:\d{2})\]')
MAX_W = 900


class Cites:
    def __init__(self, md):
        self.dirs = {p.name[:2]: p.name for p in sorted(FRAMES_SRC.iterdir()) if p.is_dir()}
        self.disk = {}
        for d in self.dirs.values():
            self.disk[d[:2]] = sorted(f.name for f in (FRAMES_SRC / d).glob('*.jpg'))
        self.lookup = {}
        for m in FULL.finditer(md):
            self.lookup.setdefault((m.group(1), m.group(2)), m.group(3))
        self.used = {}      # frame path -> True
        self.unresolved = []

    @staticmethod
    def _sec(mmss):
        m, s = mmss.split(':')
        return int(m) * 60 + int(s)

    def nearest(self, lesson, minute):
        files = self.disk.get(lesson) or []
        if not files:
            return None
        t = self._sec(minute)
        best = min(files, key=lambda f: (abs(int(f[3:5]) * 60 + int(f[5:7]) - t), f))
        return f'frames/{self.dirs[lesson]}/{best}'

    def obj(self, lesson, minute, frame=None):
        resolved = 'exact'
        cited = frame
        if frame is None:
            frame = self.lookup.get((lesson, minute))
            resolved = 'lookup'
        if frame is None or not (FRAMES_SRC.parent / frame).exists():
            frame = self.nearest(lesson, minute)
            resolved = 'nearest'
        if frame is None:
            self.unresolved.append(f'{lesson}·{minute}')
            return dict(lesson=lesson, minute=minute, frame=None, resolved='missing')
        self.used[frame] = True
        o = dict(lesson=lesson, minute=minute, frame=frame, resolved=resolved)
        if cited and cited != frame:
            o['frame_cited'] = cited
        return o

    def parse(self, text):
        """-> (clean text, [citation objects]) in order of appearance."""
        out = []
        spans = []
        for m in FULL.finditer(text):
            spans.append((m.start(), m.end(), self.obj(m.group(1), m.group(2), m.group(3))))
        for m in SHORT.finditer(text):
            if not any(a <= m.start() < b for a, b, _ in spans):
                spans.append((m.start(), m.end(), self.obj(m.group(1), m.group(2))))
        spans.sort(key=lambda x: x[0])
        clean, last = [], 0
        for a, b, o in spans:
            clean.append(text[last:a])
            last = b
            out.append(o)
        clean.append(text[last:])
        return tidy(''.join(clean)), out


def tidy(s):
    s = s.replace('**', '').replace('`', '')
    s = re.sub(r'\s+', ' ', s)
    s = re.sub(r'\s+([.,;:)])', r'\1', s)
    s = re.sub(r'\(\s*\)', '', s)
    return s.strip()


def sections(md):
    parts = re.split(r'^## (\d+)\. (.*)$', md, flags=re.M)
    out = {}
    for i in range(1, len(parts), 3):
        out[int(parts[i])] = (parts[i + 1].strip(), parts[i + 2])
    return out


def subsections(body):
    parts = re.split(r'^### (.*)$', body, flags=re.M)
    return [(parts[i].strip(), parts[i + 1]) for i in range(1, len(parts), 2)]


def table_rows(body):
    rows = []
    for line in body.splitlines():
        line = line.strip()
        if not line.startswith('|') or re.match(r'^\|[-\s|]+\|$', line):
            continue
        cells = [c.strip() for c in line.strip('|').split('|')]
        rows.append(cells)
    return rows[1:] if rows else rows    # drop header


def items_of(body, C):
    """Bullets / numbered items (one level of nesting) -> [{text, citations, items}]."""
    out = []
    for line in body.splitlines():
        m = re.match(r'^(\s*)(?:[-*]|\d+\.)\s+(?:\[ \]\s+)?(.*)$', line)
        if not m:
            if out and line.strip() and not line.startswith('#'):
                tgt = out[-1]['items'][-1] if out[-1]['items'] else out[-1]
                tgt['_raw'] += ' ' + line.strip()
            continue
        node = dict(_raw=m.group(2), items=[])
        if len(m.group(1)) >= 2 and out:
            out[-1]['items'].append(node)
        else:
            out.append(node)

    def fin(n):
        raw = n.pop('_raw')
        m = re.match(r'^\*\*(.+?)\*\*\s*(.*)$', raw, flags=re.S)
        if m and (m.group(1).rstrip().endswith((':', '.')) or not m.group(2)):
            n['title'] = tidy(m.group(1)).rstrip(':.').strip()
            raw = m.group(2)
        n['text'], n['citations'] = C.parse(raw)
        for c in n['items']:
            fin(c)
        if not n['items']:
            n.pop('items')
        return n
    return [fin(n) for n in out]


def parse_glossary(body, C):
    entries = []
    for title, blk in subsections(body):
        clean_fields = []
        for it in items_of(blk, C):
            f = dict(label=it.get('title', ''), text=it['text'], citations=it['citations'])
            if it.get('items'):
                f['items'] = it['items']
            clean_fields.append(f)
        related_raw = []
        for f in clean_fields:
            if f['label'] == 'İlgili':
                related_raw = [x.strip().rstrip('.').strip() for x in f['text'].split(',') if x.strip()]
        names = [title, re.sub(r'\([^)]*\)', ' ', title)] + [p.strip() for p in re.split(r'\s/\s|\(|\)', title) if p.strip()]
        entries.append(dict(id='kb:' + slug(title), term=title, fields=clean_fields, related_raw=related_raw,
                            contradictions=sorted(set(re.findall(r'Ç\d', blk)), key=lambda x: int(x[1:])),
                            _names=names))
    # resolve related names -> ids
    keys = []
    for e in entries:
        for n in e['_names']:
            keys.append((norm(n), e['id']))
    unresolved = []
    for e in entries:
        rel_ids = []
        for r in e['related_raw']:
            k = norm(r)
            hit = ([i for n, i in keys if n == k]
                   or [i for n, i in keys if n.startswith(k) or k.startswith(n) and len(n) > 3]
                   or [i for n, i in keys if set(k.split()) <= set(n.split())])
            if hit:
                if hit[0] != e['id'] and hit[0] not in rel_ids:
                    rel_ids.append(hit[0])
            else:
                unresolved.append(f"{e['term']} -> {r}")
        e['related'] = rel_ids
        del e['_names']
    return entries, unresolved


def parse_steps(body, C):
    steps = []
    blocks = re.split(r'^\*\*Adım (\d+) — (.+?)\*\*', body, flags=re.M)
    for i in range(1, len(blocks), 3):
        n, title, rest = int(blocks[i]), blocks[i + 1].strip().rstrip('.'), blocks[i + 2]
        lines = rest.strip().splitlines()
        lead = []
        while lines and not re.match(r'^\s*(?:[-*]|\d+\.)\s', lines[0]):
            if lines[0].strip() in ('---',):
                break
            lead.append(lines.pop(0))
        text, cites = C.parse(' '.join(lead))
        st = dict(id=f'A{n}', n=n, title=title, text=text, citations=cites,
                  items=items_of('\n'.join(l for l in lines if l.strip() != '---'), C))
        steps.append(st)
    return steps


def parse_tree(body, C):
    block = re.search(r'```\n(.*?)```', body, flags=re.S).group(1)
    nodes, cur, stack = [], None, []
    for line in block.splitlines():
        if not line.strip():
            continue
        m = re.match(r'^K(\d)\. (.*)$', line)
        if m:
            q, cites = C.parse(m.group(2))
            cur = dict(id=f'K{m.group(1)}', question=q, citations=cites, branches=[], _raw=m.group(2))
            nodes.append(cur)
            stack = []
            continue
        g = max(line.find('├─'), line.find('└─'))
        if g >= 0:
            br = dict(_raw=line[g + 2:].strip(), children=[], _col=g)
            while stack and stack[-1]['_col'] >= g:
                stack.pop()
            (stack[-1]['children'] if stack else cur['branches']).append(br)
            stack.append(br)
        elif stack:
            stack[-1]['_raw'] += ' ' + line.strip().lstrip('│').strip()

    def fin(b):
        raw = b.pop('_raw')
        b.pop('_col')
        text, cites = C.parse(raw)
        b['text'], b['citations'] = text, cites
        cond, _, outcome = text.partition('→')
        b['condition'] = cond.strip() if outcome else ''
        outcome = outcome.strip() if outcome else text
        nm = re.search(r'(?:→\s*)?\b(K\d)\s*$', outcome)
        b['next'] = nm.group(1) if nm else None
        if nm:
            outcome = outcome[:nm.start()].rstrip(' →;').strip()
        b['outcome'] = outcome
        for c in b['children']:
            fin(c)
        return b
    for n in nodes:
        n.pop('_raw')
        for b in n['branches']:
            fin(b)
    note = body[body.rfind('```') + 3:].strip().split('\n---')[0].strip()
    return dict(root='K0', nodes=nodes, note=tidy(note))


def frame_copy(paths):
    """Copy referenced frames into OUT/frames, downscaled to <= MAX_W wide (PIL -> ffmpeg -> plain copy)."""
    dst_root = OUT / 'frames'
    dst_root.mkdir(parents=True, exist_ok=True)
    method = 'copy'
    try:
        from PIL import Image  # noqa: F401
        method = 'pil'
    except Exception:
        if shutil.which('ffmpeg'):
            method = 'ffmpeg'
    want = set()
    manifest = {}
    old = {}
    if (dst_root / 'manifest.json').exists():
        import json
        old = json.loads((dst_root / 'manifest.json').read_text()).get('frames', {})
    for fr in sorted(paths):
        src = FRAMES_SRC.parent / fr
        dst = OUT / fr
        want.add(dst.resolve())
        dst.parent.mkdir(parents=True, exist_ok=True)
        fresh = (dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime and dst.stat().st_size > 0
                 and fr in old and old[fr].get('src_sha256') == sha256(src))
        used = old[fr].get('method', method) if fresh else method
        if not fresh:
            sw, _ = jpeg_size(src)
            if sw <= MAX_W:
                used = 'copy'
                shutil.copyfile(src, dst)
            elif method == 'pil':
                from PIL import Image
                im = Image.open(src)
                im = im.resize((MAX_W, round(im.height * MAX_W / im.width)), Image.LANCZOS)
                im.convert('RGB').save(dst, 'JPEG', quality=70, optimize=True)
            elif method == 'ffmpeg':
                r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(src), '-vf', f"scale='min({MAX_W},iw)':-2",
                                    '-q:v', '6', '-map_metadata', '-1', str(dst)], capture_output=True, text=True)
                if r.returncode != 0:
                    used = 'copy'
                    shutil.copyfile(src, dst)
            else:
                shutil.copyfile(src, dst)
        w, h = jpeg_size(dst)
        manifest[fr] = dict(bytes=dst.stat().st_size, h=h, w=w, lesson=fr.split('/')[1][:2], method=used, sha256=sha256(dst),
                            src=rel(src), src_sha256=sha256(use(src)))
    # remove frames no longer referenced
    for p in sorted(dst_root.rglob('*.jpg')):
        if p.resolve() not in want:
            p.unlink()
    for d in sorted(dst_root.iterdir()):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()
    return manifest, method


def jpeg_size(p):
    with open(p, 'rb') as f:
        data = f.read()
    i = 2
    while i < len(data) - 9:
        if data[i] != 0xFF:
            i += 1
            continue
        mk = data[i + 1]
        if mk in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            h, w = struct.unpack('>HH', data[i + 5:i + 9])
            return w, h
        if mk in (0xD8, 0x01) or 0xD0 <= mk <= 0xD7:
            i += 2
            continue
        ln = struct.unpack('>H', data[i + 2:i + 4])[0]
        i += 2 + ln
    return 0, 0


def build():
    md = read_text(KB_MD)
    C = Cites(md)
    S = sections(md)
    head = md.split('\n## 0.')[0]
    title = head.splitlines()[0].lstrip('# ').strip()

    # §0 lessons
    lessons = []
    for r in table_rows(S[0][1].split('**Sıra notu')[0]):
        n = r[0]
        lessons.append(dict(lesson=n, title=r[1], url=r[2], duration=r[3], content=r[4], frame_dir=C.dirs.get(n)))
    order_note, order_cites = C.parse('**Sıra notu' + S[0][1].split('**Sıra notu', 1)[1].split('\n---')[0])

    # §1 principles
    principles = []
    for m in re.finditer(r'^(\d+)\. \*\*(.+?)\*\*\s*(.*)$', S[1][1], flags=re.M):
        text, cites = C.parse(m.group(3))
        principles.append(dict(n=int(m.group(1)), title=m.group(2).rstrip('.'), text=text, citations=cites))

    glossary, unresolved_rel = parse_glossary(S[2][1], C)
    steps = parse_steps(S[3][1], C)
    tree = parse_tree(S[4][1], C)

    checklists = []
    for t, blk in subsections(S[5][1]):
        m = re.match(r'(\d+\.\d+)\s+(.*)', t)
        checklists.append(dict(id=m.group(1), title=m.group(2), items=items_of(blk.split('\n---')[0], C)))

    mistakes = []
    for r in table_rows(S[6][1]):
        mk, mc = C.parse(r[1])
        co, cc = C.parse(r[2])
        _, sc = C.parse(r[3])
        mistakes.append(dict(n=int(r[0]), mistake=mk, correction=co, citations=mc + cc + sc))

    sub7 = dict(subsections(S[7][1]))
    style = items_of(sub7['7.1 Öğretme tarzı'], C)
    phr_body, _, tone = sub7['7.2 İmza ifadeler'].partition('**Mentörün ton rehberi')
    phrases = []
    for r in table_rows(phr_body):
        p, pc = C.parse(r[0])
        cx, cc = C.parse(r[1])
        _, sc = C.parse(r[2])
        phrases.append(dict(phrase=p, context=cx, citations=pc + cc + sc))
    tone_text, tone_c = C.parse(tone.split('\n---')[0].split(':**', 1)[-1])

    cases = []
    case_body, _, notes = S[8][1].partition('**Vaka kullanım notları:**')
    for r in table_rows(case_body):
        cs, c1 = C.parse(r[1])
        te, c2 = C.parse(r[2])
        _, c3 = C.parse(r[3])
        cases.append(dict(id=r[0], case=cs, teaches=te, citations=c1 + c2 + c3))
    case_notes = items_of(notes.split('\n---')[0], C)

    sub9 = dict(subsections(S[9][1]))
    t91, _, extra = sub9['9.1 Dersler arası çelişki ve gerilim kaydı'].partition('**Ek küçük tutarsızlıklar:**')
    contradictions = []
    for r in table_rows(t91):
        code = r[0].strip('*')
        a, ac = C.parse(r[2])
        b, bc = C.parse(r[3])
        g, gc = C.parse(r[4])
        contradictions.append(dict(code=code, topic=tidy(r[1]), a=a, a_citations=ac, b=b, b_citations=bc,
                                   guidance=g, citations=ac + bc + gc))
    minor = items_of(extra, C)
    b92 = sub9['9.2 Derslerde tanımı ya da kuralı olmayan konular']
    undefined_lead = tidy(b92.split('\n- ')[0])
    undefined = items_of(b92, C)
    b93 = sub9['9.3 Güvenilirliği düşük ifadeler']
    low_lead = tidy(b93.split('\n- ')[0])
    low = items_of(b93, C)

    manifest, method = frame_copy(C.used)
    write_json('frames/manifest.json', dict(count=len(manifest), max_width=MAX_W, method=method, frames=manifest))

    kb = dict(
        title=title, source=rel(KB_MD),
        intro=tidy(re.sub(r'^>\s?', '', head.split('\n', 1)[1], flags=re.M).split('---')[0]),
        lessons=lessons, lesson_order_note=dict(text=order_note, citations=order_cites),
        principles=principles, glossary=glossary, steps=steps, decision_tree=tree, checklists=checklists,
        mistakes=mistakes, voice=dict(style=style, phrases=phrases, tone_guide=dict(text=tone_text, citations=tone_c)),
        cases=dict(items=cases, notes=case_notes),
        uncovered=dict(contradictions=contradictions, minor_inconsistencies=minor,
                       undefined=dict(lead=undefined_lead, items=undefined),
                       low_reliability=dict(lead=low_lead, items=low)),
        frames=sorted(manifest),
    )
    write_json('kb.json', kb)
    return dict(kb=kb, unresolved_citations=C.unresolved, unresolved_related=unresolved_rel, frame_method=method,
                frames=len(manifest))


if __name__ == '__main__':
    r = build()
    print({k: v for k, v in r.items() if k != 'kb'})
