"""indicator_lab -> site/data/state.json + site/data/candles/<SYM>_<TF>.json.

state: latest row per symbol x TF from indicator_lab/journal/state_log.csv (written by daily_log.py, v3 logic,
cTrader data). If the log is empty/missing, falls back to `daily_log.py --dry-run`-equivalent computation by importing
daily_log.state() (read-only on our side). No account data exists in these sources; `pos` is the price location
inside the bias range (0 = protected/low end, 1 = high end), NOT a trade position.

candles: TV-session-parity bars from indicator_lab/data.py (cache data/<SYM>_<tf>.json when it is at least as new
as the cTrader H1 source, else data.build() in memory — this pipeline never writes into indicator_lab). A trailing
bar that may still be forming (open + tf > last H1 close) is dropped, like daily_log.py does.
"""
import csv
import json
import sys

from common import LAB, STATE_LOG, SYMS, TFS, use, write_json

N_BARS = 600
TF_SEC = {'1h': 3600, '4h': 14400, '1D': 86400}


def _f(x):
    if x in ('', None):
        return None
    try:
        return float(x)
    except ValueError:
        return x


def _i(x):
    return None if x in ('', None) else int(x)


def _event(s):
    """'2026-11-19 15:00 (-1)' -> {'utc': '2026-11-19 15:00', 'code': -1}"""
    if not s:
        return None
    t, _, c = s.partition(' (')
    return dict(utc=t.strip(), code=int(c.rstrip(')')) if c else None)


def row_to_state(r):
    return dict(
        tf=r['tf'], bias_tf=r['bias_tf'], bar_utc=r['bar_utc'], close=_f(r['close']),
        bias=r['bias'], lock=bool(_i(r['bias_lock'])), stale=bool(_i(r['bias_stale'])), bias_event=_i(r['bias_event']),
        protected=_f(r['hProt']), target=_f(r['hExt']),
        range=dict(q1=_f(r['q1']), mid=_f(r['mid']), q3=_f(r['q3'])),
        pos=_f(r['pos']),
        zone=dict(in_zone=bool(_i(r['inZone'])), side=r['zone_side'] or None, stars=_i(r['stars'])),
        chart=dict(trend=_i(r['chart_trend']), event=_i(r['chart_event']), protected=_f(r['cProt']),
                   extreme=_f(r['cExt']), last_event=_event(r['last_chart_event_utc'])),
        last_bias_event=_event(r['last_bias_event_utc']),
        gann73=dict(L4=_f(r['gL4']), MID=_f(r['gM']), U4=_f(r['gU4'])),
        logged_utc=r['logged_utc'], log_date=r['log_date'], data_age_h=_f(r['data_age_h']),
    )


def load_log():
    if not STATE_LOG.exists():
        return []
    with open(use(STATE_LOG), newline='') as f:
        return [r for r in csv.DictReader(f)]


def compute_live():
    """Fallback: same computation daily_log.py performs (v3, seed 'tv'), without appending to its journal."""
    import time
    sys.path.insert(0, str(LAB))
    import daily_log  # noqa: E402
    now = time.time()
    rows = []
    for s in SYMS:
        for tf in TFS:
            st = daily_log.state(s, tf, now)
            st.update(log_date=time.strftime('%Y-%m-%d', time.gmtime(now)),
                      logged_utc=time.strftime('%Y-%m-%d %H:%M', time.gmtime(now)))
            rows.append({k: str(v) for k, v in st.items()})
    return rows


def build_state():
    rows = load_log()
    source = 'indicator_lab/journal/state_log.csv'
    if not rows:
        rows, source = compute_live(), 'indicator_lab/daily_log.py (computed at build)'
    latest = {}
    for r in rows:
        k = (r['sym'], r['tf'])
        if k not in latest or (r['log_date'], r['logged_utc']) >= (latest[k]['log_date'], latest[k]['logged_utc']):
            latest[k] = r
    out = {}
    for s in SYMS:
        tfs = {tf: row_to_state(latest[(s, tf)]) for tf in TFS if (s, tf) in latest}
        if not tfs:
            continue
        out[s] = dict(symbol=s, tv_symbol=f'FUSIONMARKETS:{s}', tfs=tfs,
                      as_of=max(v['bar_utc'] for v in tfs.values()))
    missing = [f'{s} {tf}' for s in SYMS for tf in TFS if (s, tf) not in latest]
    write_json('state.json', dict(source=source, indicator='Mentor · Bias + Gann v3 (published logic, seed tv)',
                                  symbols=out, missing=missing,
                                  fields_note='pos = price location in the bias range (not a trade position); '
                                              'protected = hProt, target = hExt; gann73 = 73-bar box L4/MID/U4.'))
    return dict(source=source, symbols=len(out), rows=sum(len(v['tfs']) for v in out.values()), missing=missing)


def build_candles():
    sys.path.insert(0, str(LAB))
    import data  # noqa: E402  (indicator_lab/data.py)
    import os
    stats = {}
    for s in SYMS:
        src = os.path.join(data.SRC, f'{s}_H1.json')
        use(src)
        h1_last = None
        for tf in TFS:
            cache = os.path.join(data.CACHE, f'{s}_{tf}.json')
            if os.path.exists(cache) and os.path.getmtime(cache) >= os.path.getmtime(src):
                bars, how = json.load(open(use(cache))), 'cache'
            else:
                bars, how = data.build(s, tf), 'build'
            if tf == '1h':
                h1_last = bars[-1][0] + 3600
            while bars and tf != '1h' and h1_last and bars[-1][0] + TF_SEC[tf] > h1_last:
                bars = bars[:-1]
            tail = [[int(b[0])] + [float(x) for x in b[1:5]] for b in bars[-N_BARS:]]
            write_json(f'candles/{s}_{tf}.json', dict(symbol=s, tf=tf, fields=['t', 'o', 'h', 'l', 'c'],
                                                     t_unit='unix seconds UTC, bar open (TV label)',
                                                     source='cTrader Fusion bid H1 via indicator_lab/data.py '
                                                            '(TV per-symbol NY session resampling)',
                                                     count=len(tail), first=tail[0][0], last=tail[-1][0],
                                                     bars=tail), compact=True)
            stats[f'{s}_{tf}'] = dict(count=len(tail), first=tail[0][0], last=tail[-1][0], via=how)
    return stats


def build():
    return dict(state=build_state(), candles=build_candles())


if __name__ == '__main__':
    print(json.dumps(build(), indent=1))
