"""Inventory of Google Timeline visit placeIDs. Local only, no network.

Usage: .venv/bin/python pipeline/places-inventory.py sources/<export>.json <work>
Writes <workdir>/places-inventory.json (per-placeID stats) and prints a summary.
"""
import json, math, os, sys, collections
from datetime import datetime

src, work = sys.argv[1], sys.argv[2]
CFG = json.load(open(os.environ.get('TRIPS_CONFIG', 'trips.config.json')))
# Home eras from the config: (name, lat, lon, start inclusive, end exclusive = next home's start)
_h = CFG['homes']
HOMES = [(h['name'], h['lat'], h['lon'], h.get('from') if i else None, _h[i + 1].get('from') if i + 1 < len(_h) else None)
         for i, h in enumerate(_h)]

def km(a, b, c, d):
    r = math.radians
    h = math.sin(r(c - a) / 2) ** 2 + math.cos(r(a)) * math.cos(r(c)) * math.sin(r(d - b) / 2) ** 2
    return 6371.0088 * 2 * math.asin(min(1, math.sqrt(h)))

def home_for(day):
    for name, la, lo, start, end in HOMES:
        if (start is None or day >= start) and (end is None or day < end):
            return name, la, lo

data = json.load(open(src))
visits = []
for x in data:
    if 'visit' not in x:
        continue
    tc = x['visit']['topCandidate']
    lat, lon = map(float, tc['placeLocation'].removeprefix('geo:').split(','))
    s, e = datetime.fromisoformat(x['startTime']), datetime.fromisoformat(x['endTime'])
    day = x['startTime'][:10]
    hname, hla, hlo = home_for(day)
    visits.append(dict(pid=tc.get('placeID'), sem=tc.get('semanticType', 'Unknown'), lat=lat, lon=lon,
                       start=x['startTime'], year=day[:4], mins=(e - s).total_seconds() / 60,
                       level=x['visit'].get('hierarchyLevel', '0'), home=hname,
                       dhome=km(hla, hlo, lat, lon)))

def bucket(m):
    return '<10m' if m < 10 else '10-30m' if m < 30 else '30m-2h' if m < 120 else '2-8h' if m < 480 else '8h+'

per = {}
for v in visits:
    p = per.setdefault(v['pid'], dict(placeID=v['pid'], lat=v['lat'], lon=v['lon'], visits=0, minutes=0.0,
                                     maxMinutes=0.0, years=set(), sem=collections.Counter(), first=v['start'],
                                     last=v['start'], minHomeKm=v['dhome'], levels=set()))
    p['visits'] += 1; p['minutes'] += v['mins']; p['maxMinutes'] = max(p['maxMinutes'], v['mins'])
    p['years'].add(v['year']); p['sem'][v['sem']] += 1; p['levels'].add(v['level'])
    p['first'] = min(p['first'], v['start']); p['last'] = max(p['last'], v['start'])
    p['minHomeKm'] = min(p['minHomeKm'], v['dhome'])

def is_homeish(p):
    return p['sem'].get('Home') or p['minHomeKm'] < 0.15

def useful(p):  # 30+ min visit at some point, not the home itself
    return p['maxMinutes'] >= 30 and not is_homeish(p)

out = []
for p in per.values():
    out.append(dict(p, years=sorted(p['years']), sem=dict(p['sem']), levels=sorted(p['levels']),
                    minutes=round(p['minutes']), maxMinutes=round(p['maxMinutes']), minHomeKm=round(p['minHomeKm'], 2),
                    useful=bool(useful(p)), awayFromMetro=p['minHomeKm'] > 50))
json.dump(sorted(out, key=lambda p: -p['visits']), open(f'{work}/places-inventory.json', 'w'), indent=1)

P = list(per.values())
print('visits', len(visits), '| unique placeIDs', len(P), '| missing placeID', sum(1 for v in visits if not v['pid']))
print('hierarchyLevel of visits', dict(collections.Counter(v['level'] for v in visits)))
print('semanticType (visits)', dict(collections.Counter(v['sem'] for v in visits)))
print('\nby year: visits / unique placeIDs / useful placeIDs (30m+, not home) / useful away >50km')
for y in sorted({v['year'] for v in visits}):
    vy = [v for v in visits if v['year'] == y]
    ids = {v['pid'] for v in vy}
    u = {v['pid'] for v in vy if v['mins'] >= 30 and not is_homeish(per[v['pid']])}
    ua = {v['pid'] for v in vy if v['mins'] >= 30 and not is_homeish(per[v['pid']]) and v['dhome'] > 50}
    print(f'  {y}: {len(vy):5d} {len(ids):5d} {len(u):5d} {len(ua):5d}')
print('\nplaceIDs by longest single visit:', dict(collections.Counter(bucket(p['maxMinutes']) for p in P)))
print('visits by duration:', dict(collections.Counter(bucket(v['mins']) for v in visits)))
print('\nhome-ish placeIDs (Home tag or <150 m from home):', sum(1 for p in P if is_homeish(p)))
for r in [0.15, 2, 25, 50]:
    print(f'placeIDs whose nearest visit is >{r} km from the home of the day:', sum(1 for p in P if p['minHomeKm'] > r))
U = [p for p in P if useful(p)]
print('\nUSEFUL SET (30m+ once, not home):', len(U), '| of which >50 km from home:', sum(1 for p in U if p['minHomeKm'] > 50),
      '| in 2025-2026:', sum(1 for p in U if {'2025', '2026'} & p['years']))
print('useful by semanticType:', dict(collections.Counter(max(p['sem'], key=p['sem'].get) for p in U)))
