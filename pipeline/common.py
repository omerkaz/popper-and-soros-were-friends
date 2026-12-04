"""Shared paths and helpers for the hub data pipeline (stdlib only)."""
import hashlib
import json
import os
import re
import unicodedata
from pathlib import Path

HUB = Path(__file__).resolve().parents[1]
MARKETS = HUB.parent                       # ~/markets
OUT = HUB / 'site' / 'data'
MENTOR = MARKETS / 'mentor'
ONTOLOGY = MENTOR / 'ontology' / 'ontology.json'
KB_MD = MENTOR / 'docs' / 'MENTOR_KNOWLEDGE_BASE.md'
FRAMES_SRC = MENTOR / 'docs' / 'frames'
LAB = MARKETS / 'indicator_lab'
STATE_LOG = LAB / 'journal' / 'state_log.csv'
SYMS = ['XAUUSD', 'EURUSD', 'USDX', 'NAS100']
TFS = ['1h', '4h', '1D']

# inputs whose hashes go into meta.json (filled by the builders, relative to ~/markets)
INPUTS = set()


def rel(p):
    """Path relative to ~/markets as a forward-slash string (never an absolute home path in public output)."""
    return Path(p).resolve().relative_to(MARKETS).as_posix()


def use(p):
    INPUTS.add(rel(p))
    return Path(p)


def read_text(p):
    return use(p).read_text(encoding='utf-8')


def sha256(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def write_json(name, obj, compact=False):
    """Deterministic JSON: sorted keys, UTF-8, trailing newline."""
    p = OUT / name
    p.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        s = json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    else:
        s = json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=1)
    tmp = p.with_suffix(p.suffix + '.tmp')
    tmp.write_text(s + '\n', encoding='utf-8')
    os.replace(tmp, p)
    return p


def load_out(name):
    return json.loads((OUT / name).read_text(encoding='utf-8'))


_TR = str.maketrans({'ı': 'i', 'İ': 'i', 'ş': 's', 'Ş': 's', 'ğ': 'g', 'Ğ': 'g', 'ü': 'u', 'Ü': 'u',
                     'ö': 'o', 'Ö': 'o', 'ç': 'c', 'Ç': 'c', 'â': 'a', 'î': 'i', 'û': 'u'})


def slug(s):
    s = s.translate(_TR).lower()
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode()
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')
    return s


def norm(s):
    """Loose key for matching names (Turkish-insensitive, punctuation-insensitive)."""
    return re.sub(r'-+', ' ', slug(s)).strip()
