"""Days in each country: a day counts for every country with real presence on that local date, so a day can
count for several countries (the day you fly from one to another counts for both).

Presence comes from:
  - visits (Google's stays): every local date a visit touches, in the country of its city;
  - path points (Google's sampled positions), placed in the country of the nearest GeoNames city (within 200 km);
  - nights: the place where you were at 03:00 counts for that date (corrections included, since nights.json has them).
Flyovers do not count: a path point inside a flight, or faster than 500 km/h from both of its neighbours, is dropped.
A city counts on a date only with 60 minutes or more of visits there that day.
Silences of up to 7 days with the same country on both sides are filled in and marked as bridged.
Thresholds follow the descriptions in Dawarich's residency counter (reimplemented, no code copied).

Usage: python3 -I count-days.py <workdir> <assets> <geonames dir>
Output: <workdir>/days.json  {"rule": …, "countries": {code: name}, "days": {date: {"c": [codes], "b": [bridged codes], "cities": {cityId: minutes}}}}"""
import bisect, glob, json, math, sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

work, assets, ref = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
FLYOVER_KMH = 500      # a point this fast from both neighbours is in the air
CITY_MINUTES = 60      # minimum time in a city for it to count that day
BRIDGE_DAYS = 7        # longest silence filled in when the country is the same on both sides
POINT_CITY_KM = 200    # a path point further than this from any city gets no country (sea, desert)


def js(p):
    s = p.read_text(); return json.loads(s[s.index('{'):].strip().rstrip(';'))


def km(a, b, c, d):
    p, q = math.radians(a), math.radians(c)
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(d - b) / 2) ** 2
    return 12742.0176 * math.asin(min(1, math.sqrt(h)))


geo = js(assets / 'geography.js')
detail = js(assets / 'detail.js')
nights = json.loads((work / 'nights.json').read_text())['nights']
movements = json.loads((assets / 'movements.json').read_text())['records']
state_p = work / 'state-rev6.json'
reviews = json.loads(state_p.read_text()).get('reviews', {}) if state_p.exists() else {}

# GeoNames: country names and a 1-degree grid of cities for path points.
names = {}
for line in (ref / 'countries.txt').read_text(encoding='utf-8').splitlines():
    if line and not line.startswith('#'):
        f = line.split('\t')
        if len(f) > 4:
            names[f[0]] = f[4]
grid = defaultdict(list)
for line in (ref / 'cities15000.txt').read_text(encoding='utf-8').splitlines():
    f = line.split('\t')
    if len(f) > 17:
        lat, lon = float(f[4]), float(f[5])
        grid[(math.floor(lat), math.floor(lon))].append((lat, lon, f[8], f[17]))


def nearest_city(lat, lon):
    best, bd = None, POINT_CITY_KM
    for r in (1, 2):  # search the nearest cells first, widen once if nothing was close
        for i in range(-r, r + 1):
            for j in range(-r, r + 1):
                for c in grid.get((math.floor(lat) + i, (math.floor(lon) + j + 180) % 360 - 180), ()):
                    d = km(lat, lon, c[0], c[1])
                    if d < bd:
                        bd, best = d, c
        if best:
            return best
    return None


def offset_of(s):
    if s.endswith('Z'):
        return timedelta(0)
    sign = -1 if s[-6] == '-' else 1
    return sign * timedelta(hours=int(s[-5:-3]), minutes=int(s[-2:]))


def local_date(ms, off):
    return (datetime.fromtimestamp(ms / 1000, timezone.utc) + off).date().isoformat()


days = defaultdict(lambda: {'events': [], 'cities': defaultdict(list)})  # events: (ms, country); cities: time intervals

# --- visits ---------------------------------------------------------------
visits = sorted(detail['visits'], key=lambda v: v['startMs'])
for v in visits:
    g = geo.get(str(v.get('cityId')), {})
    cc = g.get('countryCode')
    if not cc:
        continue
    off = offset_of(v['start'])
    t = v['startMs']
    while t < v['endMs']:
        d = local_date(t, off)
        day_end = int((datetime.fromisoformat(d) + timedelta(days=1) - off).replace(tzinfo=timezone.utc).timestamp() * 1000)
        seg_end = min(v['endMs'], day_end)
        days[d]['events'].append((t, cc))
        days[d]['events'].append((seg_end - 1, cc))
        days[d]['cities'][str(v['cityId'])].append((t, seg_end))
        t = seg_end

# --- path points -------------------------------------------------------------
flights = []
for m in movements:
    rv = reviews.get(m['id'], {})
    if rv.get('exclude'):
        continue
    if rv.get('mode', m.get('mode')) == 'flying':
        flights.append((m['startMs'], m['endMs']))
flights.sort()
f_starts = [f[0] for f in flights]


def in_flight(ms):
    i = bisect.bisect_right(f_starts, ms) - 1
    return i >= 0 and flights[i][0] <= ms <= flights[i][1]


points = []
for f in sorted(glob.glob(str(assets / 'paths' / '*.json'))):
    for seg in json.loads(Path(f).read_text()):
        points += [p for p in seg['points'] if len(p) >= 3]
points.sort(key=lambda p: p[2])


def speed(a, b):
    h = abs(b[2] - a[2]) / 3.6e6
    return km(a[0], a[1], b[0], b[1]) / h if h > 0 else float('inf')


dropped = {'flight': 0, 'fast': 0, 'far': 0}
tzs = {}
for i, p in enumerate(points):
    if in_flight(p[2]):
        dropped['flight'] += 1; continue
    prev, nxt = points[i - 1] if i else None, points[i + 1] if i + 1 < len(points) else None
    if prev and nxt and speed(prev, p) > FLYOVER_KMH and speed(p, nxt) > FLYOVER_KMH:
        dropped['fast'] += 1; continue
    c = nearest_city(p[0], p[1])
    if not c:
        dropped['far'] += 1; continue
    tz = tzs.get(c[3]) or tzs.setdefault(c[3], ZoneInfo(c[3]))
    d = datetime.fromtimestamp(p[2] / 1000, tz).date().isoformat()
    days[d]['events'].append((p[2], c[2]))

# --- nights (03:00 local, corrections included) --------------------------------
for n in nights:
    if n.get('country') and n['category'] not in ('unknown', 'transit', 'no_data'):
        days[n['date']]['events'].append((None, n['country']))

# --- per day, then bridge silences ----------------------------------------------
def minutes(iv):
    total, end = 0, None
    for a, b in sorted(iv):
        if end is None or a > end:
            total += b - a; end = b
        elif b > end:
            total += b - end; end = b
    return total / 60000


out = {}
for d, x in days.items():
    ev = sorted(x['events'], key=lambda e: (e[0] is not None, e[0] or 0))  # the 03:00 night first, then by time
    cs = list(dict.fromkeys(e[1] for e in ev))
    mins = {k: minutes(iv) for k, iv in x['cities'].items()}  # Google nests visits: merge before adding up
    out[d] = {'c': cs, 'first': ev[0][1], 'last': ev[-1][1],
              'cities': {k: round(m) for k, m in mins.items() if m >= CITY_MINUTES}}
dates = sorted(out)
bridged = 0
for a, b in zip(dates, dates[1:]):
    gap = (date.fromisoformat(b) - date.fromisoformat(a)).days - 1
    if 0 < gap <= BRIDGE_DAYS and out[a]['last'] == out[b]['first']:
        for k in range(1, gap + 1):
            d = (date.fromisoformat(a) + timedelta(days=k)).isoformat()
            out[d] = {'c': [out[a]['last']], 'b': [out[a]['last']], 'cities': {}}
            bridged += 1
for v in out.values():
    v.pop('first', None); v.pop('last', None)

seen = {c for v in out.values() for c in v['c']}
countries = {c: names.get(c) or next((g['countryName'] for g in geo.values() if g.get('countryCode') == c), c) for c in sorted(seen)}
(work / 'days.json').write_text(json.dumps({
    'rule': {'flyoverKmh': FLYOVER_KMH, 'cityMinutes': CITY_MINUTES, 'bridgeDays': BRIDGE_DAYS, 'pointCityKm': POINT_CITY_KM},
    'countries': countries, 'days': dict(sorted(out.items()))}, ensure_ascii=False, separators=(',', ':')))
multi = sum(len(v['c']) > 1 for v in out.values())
print('%d days with presence (%d in more than one country, %d bridged); path points dropped: %s' % (len(out), multi, bridged, dropped))
