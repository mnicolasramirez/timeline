"""For every unknown/transit night, find the last visit before 03:00 and the first visit after,
group consecutive nights into episodes, and write night-context.json.
Usage: python3 -I night-context.py <assets> <nights.json> <out.json>"""
import collections, json, os, sys, bisect, math
from datetime import date, timedelta, datetime
from pathlib import Path

assets, nights_path, out_path = map(Path, sys.argv[1:4])
CFG = json.loads(Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json')).read_text())
# The review of doubtful nights covers the current home only: from config "reviewFrom", else the last home's start.
REVIEW_FROM = CFG.get('reviewFrom') or CFG['homes'][-1].get('from') or '0000-00-00'

def load_js(p):
    s = p.read_text()
    return json.loads(s[s.index('{'):].strip().rstrip(';'))

detail = load_js(assets / 'detail.js')
geo = load_js(assets / 'geography.js')
data = json.loads(nights_path.read_text())
HOME = data['policy']['home']

def km(a, b):
    p, q = math.radians(a[0]), math.radians(b[0])
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 6371.0088 * 2 * math.asin(min(1, math.sqrt(h)))

visits = sorted((v for v in detail['visits'] if str(v['hierarchyLevel']) == '0'), key=lambda v: v['startMs'])
starts = [v['startMs'] for v in visits]
ends_sorted = sorted(visits, key=lambda v: v['endMs'])
ends = [v['endMs'] for v in ends_sorted]

def describe(v):
    if not v:
        return None
    g = geo.get(str(v['cityId']), {})
    return {'start': v['start'], 'end': v['end'], 'area': g.get('cityName', ''), 'country': g.get('countryCode', ''),
            'homeKm': round(km([v['lat'], v['lon']], HOME), 1), 'semantic': v.get('semanticType'), 'lat': v['lat'], 'lon': v['lon']}

# The home's UTC offset for 03:00 lookups: the most common offset among visits in the review period.
_offs = collections.Counter(v['start'][-6:] for v in visits if v['start'][:10] >= REVIEW_FROM and v['start'][-6] in '+-')
HOME_OFFSET = _offs.most_common(1)[0][0] if _offs else '+00:00'

def at3(day, offset_hint):
    # 03:00 local at home; good enough for context lookups.
    return int(datetime.fromisoformat(day + 'T03:00:00' + offset_hint).timestamp() * 1000)

doubt = [n for n in data['nights'] if n['category'] in ('unknown', 'transit') and n['date'] >= REVIEW_FROM]
rows = []
for n in doubt:
    ms = at3(n['date'], HOME_OFFSET)
    i = bisect.bisect_right(ends, ms) - 1
    prev = ends_sorted[i] if i >= 0 else None
    j = bisect.bisect_left(starts, ms)
    nxt = visits[j] if j < len(visits) else None
    rows.append({'date': n['date'], 'evening': str(date.fromisoformat(n['date']) - timedelta(days=1)),
                 'category': n['category'], 'reason': n.get('reason', ''), 'flightIds': n.get('flightIds', []),
                 'previousVisit': describe(prev), 'nextVisit': describe(nxt)})

# Episodes: consecutive dates.
episodes = []
for r in rows:
    if episodes and date.fromisoformat(r['date']) - date.fromisoformat(episodes[-1]['nights'][-1]['date']) == timedelta(days=1) \
            and episodes[-1]['nights'][-1]['category'] == r['category']:
        episodes[-1]['nights'].append(r)
    else:
        episodes.append({'nights': [r]})
for k, e in enumerate(episodes):
    e['id'] = 'n-%s-%s' % (e['nights'][0]['date'], e['nights'][-1]['date'])
    e['start'], e['end'] = e['nights'][0]['date'], e['nights'][-1]['date']
    e['count'] = len(e['nights'])
    e['category'] = e['nights'][0]['category']
    e['previousVisit'] = e['nights'][0]['previousVisit']
    e['nextVisit'] = e['nights'][-1]['nextVisit']
out_path.write_text(json.dumps({'episodes': episodes, 'nightCount': len(rows)}, ensure_ascii=False, indent=0))
print(len(rows), 'nights in', len(episodes), 'episodes')
for e in episodes[:8]:
    p, q = e['previousVisit'] or {}, e['nextVisit'] or {}
    print(e['start'], e['count'], e['category'], '|', p.get('area'), p.get('country'), p.get('homeKm'), '->', q.get('area'), q.get('country'), q.get('homeKm'))
