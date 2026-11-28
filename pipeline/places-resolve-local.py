"""Name places from calendar events already on disk (calendar-travel-events.json). No network.

Usage: .venv/bin/python pipeline/places-resolve-local.py sources/<export>.json <work> [ids.json] [--csv-dir=<documented-trips folder>]
Reads <work>/calendar-travel-events.json, <work>/places-inventory.json and, with --csv-dir, the lodging column
of the documented-trip CSVs (read-only).
Writes <work>/places-local.json: placeID -> {name, category, address, source, confidence, evidence[]}.
If ids.json (a list of {placeID}) is given, the output is limited to those IDs (a trial run).
"""
import json, os, sys, collections
from datetime import datetime, timedelta, date

pos = [a for a in sys.argv[1:] if not a.startswith('--')]
src, work = pos[0], pos[1]
only = {p['placeID'] for p in json.load(open(pos[2]))} if len(pos) > 2 else None
cal = json.load(open(f'{work}/calendar-travel-events.json'))
inv = {p['placeID']: p for p in json.load(open(f'{work}/places-inventory.json'))}

visits = []
for x in json.load(open(src)):
    if 'visit' in x:
        tc = x['visit']['topCandidate']
        visits.append((datetime.fromisoformat(x['startTime']), datetime.fromisoformat(x['endTime']), tc['placeID']))

def ov(a0, a1, b0, b1):
    return max(0.0, (min(a1, b1) - max(a0, b0)).total_seconds() / 60)

def clean_name(loc):
    for sep in (' (', ' - '):
        if sep in loc and not loc.split(sep)[0].strip().isdigit():
            loc = loc.split(sep)[0]
    return loc.strip()

cands = collections.defaultdict(list)
for ev in cal:
    loc = (ev.get('location') or '').strip()
    if ev['type'] in ('flight', 'ooo', 'trip'):
        continue
    if ev['type'] == 'lodging':
        d0, d1 = date.fromisoformat(ev['start'][:10]), date.fromisoformat(ev['end'][:10])
        hits = collections.Counter()
        d = d0
        while d < d1:  # night of d: where you were at 03:00 on d+1 (visit's own offset)
            for s, e, pid in visits:
                t = datetime(d.year, d.month, d.day, 3, tzinfo=s.tzinfo) + timedelta(days=1)
                if s <= t < e and inv[pid]['useful']:
                    hits[pid] += 1
            d += timedelta(days=1)
        if hits:
            pid, n = hits.most_common(1)[0]
            name = ev['title'].removeprefix('Stay at ').strip()
            cands[pid].append(dict(name=name, category='lodging', address=loc if loc != name else '',
                                   source='calendar-lodging', nights=n, of=(d1 - d0).days,
                                   date=ev['start'][:10], title=ev['title']))
        continue
    if not loc or ev.get('all_day'):
        continue
    s0, e0 = datetime.fromisoformat(ev['start']), datetime.fromisoformat(ev['end'])
    w0, w1 = s0 - timedelta(minutes=60), e0 + timedelta(minutes=60)  # events created from emails can be 1 h off
    best = None
    for s, e, pid in visits:
        if not inv[pid]['useful'] or (e - s).total_seconds() < 1200:
            continue
        o = ov(w0, w1, s, e)
        if o >= 20:
            key = (ov(s0, e0, s, e), o)
            if best is None or key > best[0]:
                best = (key, pid)
    if best:
        (core, _), pid = best
        dur = max(1, (e0 - s0).total_seconds() / 60)
        cat = 'restaurant' if ev['title'].lower().startswith('reservation at') or 'lunch' in ev['title'].lower() or 'dinner' in ev['title'].lower() else 'meeting'
        cands[pid].append(dict(name=clean_name(loc), category=cat, address=loc if clean_name(loc) != loc else '',
                               source='calendar-event', overlapShare=round(core / dur, 2),
                               date=ev['start'][:10], title=ev['title']))

# ---- documented-trip CSVs (read-only): lodging column per documented trip ----
import csv, glob, re
csv_dir = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--csv-dir=')), None)

def night_pids(d0, d1):
    seq, d = [], d0
    while d < d1:
        t_hits = [pid for s, e, pid in visits
                  if s <= datetime(d.year, d.month, d.day, 3, tzinfo=s.tzinfo) + timedelta(days=1) < e and inv[pid]['useful']]
        seq.append(t_hits[0] if t_hits else None)
        d += timedelta(days=1)
    return seq

if csv_dir:
    for f in sorted(glob.glob(f'{csv_dir}/*.csv')):
        for row in csv.DictReader(open(f, encoding='utf-8-sig')):
            lod = (row.get('lodging') or '').strip()
            if lod.lower() in ('', 'unknown') or not re.match(r'\d{4}-\d\d-\d\d$', row['trip_start']):
                continue
            hotels = [re.sub(r'\s*\([^)]*\)', '', h).strip() for h in lod.split(' | ')]
            seq = night_pids(date.fromisoformat(row['trip_start']), date.fromisoformat(row['trip_end']))
            runs = []  # consecutive distinct night places, in order
            for p in seq:
                if p and (not runs or runs[-1][0] != p):
                    runs.append([p, 0])
                if p:
                    runs[-1][1] += 1
            if not runs:
                continue
            if len(runs) == len(hotels):
                pairs, conf = [(r, h) for r, h in zip(runs, hotels)], 'high'
            elif len(hotels) == 1:
                pairs, conf = [(max(runs, key=lambda r: r[1]), hotels[0])], 'medium'
            else:
                continue  # hotels and night places do not line up; leave to Google
            for (pid, n), h in pairs:
                name, _, city = h.rpartition(', ') if ', ' in h else (h, '', '')
                cands[pid].append(dict(name=name or h, category='lodging', address=city, source='travel-csv',
                                       nights=n, of=len(seq), csvConfidence=conf, date=row['trip_start'],
                                       title=f"{os.path.basename(f)}: {row['destination_city']}"))

out = {}
for pid, cs in cands.items():
    if only and pid not in only:
        continue
    names = collections.Counter(c['name'] for c in cs)
    top, n = names.most_common(1)[0]
    c = next(c for c in cs if c['name'] == top)
    strong = (c['source'] == 'calendar-lodging' and c['nights'] >= max(1, c['of'] // 2)
              or c['source'] == 'travel-csv' and c['csvConfidence'] == 'high'
              or c.get('overlapShare', 0) >= 0.5)
    conf = 'high' if strong and len(names) == 1 else 'medium' if strong or n > 1 else 'low'
    out[pid] = dict(name=top, category=c['category'], address=c['address'],
                    source='+'.join(sorted({'csv' if x['source'] == 'travel-csv' else 'calendar' for x in cs})),
                    confidence=conf, evidence=[{k: v for k, v in x.items() if k not in ('category',)} for x in cs])
json.dump(out, open(f'{work}/places-local{"-pilot" if only else ""}.json', 'w'), indent=1, ensure_ascii=False)
print(json.dumps(dict(named=len(out), conf=collections.Counter(v['confidence'] for v in out.values()),
                      cat=collections.Counter(v['category'] for v in out.values()))))
