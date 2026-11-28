"""Map every GeoNames area used by the archive to the nearest large city (population >= 250k within 40 km),
so trips read "Melbourne" instead of "Southbank". Areas with no large city nearby keep their own name.
Usage: python3 -I metro-names.py <assets> <reference> <out.json>"""
import json, os, sys, math
from pathlib import Path

CFG = json.loads(Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json')).read_text())

assets, ref, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
s = (assets / 'geography.js').read_text(); geo = json.loads(s[s.index('{'):].strip().rstrip(';'))
big = []
for line in (ref / 'cities15000.txt').read_text().splitlines():
    f = line.split('\t')
    if len(f) == 19 and f[14].isdigit() and int(f[14]) >= 250000:
        big.append((f[1], float(f[4]), float(f[5]), f[8], int(f[14])))

def km(a, b):
    p, q = math.radians(a[0]), math.radians(b[0])
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 6371.0088 * 2 * math.asin(min(1, math.sqrt(h)))

overrides = {}
# Metro merges (config "metroMerges"): where GeoNames splits one city into several areas (departments,
# suburbs that outnumber the centre), force them to one name. An area matches by name, or by lying
# within "box" degrees of "center", in the given country.
MERGES = [dict(m, areas=set(m.get('areas', []))) for m in CFG.get('metroMerges', [])]

def merged(g):
    for m in MERGES:
        if g['countryCode'] != m['country']:
            continue
        c, b = m.get('center'), m.get('box', 0)
        if g['cityName'] in m['areas'] or (c and abs(g['lat'] - c[0]) < b and abs(g['lon'] - c[1]) < b):
            return m['name']
    return None
res = {}
for cid, g in geo.items():
    cands = [(km([g['lat'], g['lon']], [b[1], b[2]]), b) for b in big if b[3] == g['countryCode']]
    cands = [c for c in cands if c[0] <= 40]
    if cands:
        # Prefer the most populous city within reach, but only if it is not much farther than the nearest.
        nearest = min(cands, key=lambda c: c[0])
        pick = max((c for c in cands if c[0] <= nearest[0] + 15), key=lambda c: c[1][4])
        name = pick[1][0]
    else:
        name = g['cityName']
    name = merged(g) or name
    res[cid] = {'metro': overrides.get(name, name), 'area': g['cityName'], 'country': g['countryCode'], 'countryName': g['countryName'], 'region': g['regionName']}
out.write_text(json.dumps(res, ensure_ascii=False, indent=0))
print(len(res), 'areas named,', len({v['metro'] for v in res.values()}), 'distinct places')
