"""Group nights away into trips and match them to documented trips for a suggested name.
Away = foreign, domestic or transit_away; an unknown night whose inference is away also counts
(marked as inferred). A single unknown night between two away nights does not break a trip.
Usage: python3 -I detect-trips.py <workdir> <assets>
Output: <workdir>/trips-detected.json"""
import json, os, sys, glob, re
from datetime import date, timedelta
from pathlib import Path
from collections import Counter

work, assets = Path(sys.argv[1]), Path(sys.argv[2])
CFG = json.loads(Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json')).read_text())
# Trip names and country lists leave out the current home (the last entry in "homes"), so a trip from an
# earlier home era still drops the current home's country, not that era's (roadmap: per-era home country).
HOME = CFG['homes'][-1]
nights = json.loads((work / 'nights.json').read_text())['nights']
inf = {r['date']: r for r in json.loads((work / 'night-inferences.json').read_text())}
known = []
for f in sorted(glob.glob(str(work / 'known-trips-*.json'))):
    if Path(f).exists():
        known += [t for t in json.loads(Path(f).read_text()) if t.get('start') and t.get('end') and t.get('status') != 'cancelled']

def load_js(p):
    s = p.read_text(); return json.loads(s[s.index('{'):].strip().rstrip(';'))
geo = load_js(assets / 'geography.js')
ES = {}  # Spanish country names for the workbook come from config review.countryNamesEs; English otherwise
ES.update(CFG.get('review', {}).get('countryNamesEs', {}))
country_names = {v['countryCode']: v['countryName'] for v in geo.values() if v.get('countryCode')}
country_es = {k: ES.get(v, v) for k, v in country_names.items()}
HOME_CC = HOME['country']
HOME_COUNTRY = country_names.get(HOME_CC, HOME_CC)
HOME_COUNTRY_ES = ES.get(HOME_COUNTRY, HOME_COUNTRY)
HOME_EDGE = re.compile('^%s → |→ %s$' % (re.escape(HOME['name']), re.escape(HOME['name'])))
metro = {(v['area'], v['country']): v['metro'] for v in json.loads((work / 'metro-names.json').read_text()).values()}

AWAY = {'foreign', 'domestic', 'transit_away'}
seq = []
for n in nights:
    cat, inferred = n['category'], False
    if cat in ('unknown', 'transit') and n['date'] in inf:
        i = inf[n['date']]
        if i['inferredCategory'] in AWAY and i['confidence'] in ('high', 'medium'):
            cat, inferred = i['inferredCategory'], True
    seq.append({**n, 'cat': cat, 'inferred': inferred})

trips, cur, gap = [], None, 0
for n in seq:
    if n['cat'] in AWAY:
        if cur is None:
            cur = []
        cur.append(n); gap = 0
    elif cur is not None and n['cat'] == 'unknown' and gap == 0:
        cur.append(n); gap = 1
    else:
        if cur:
            while cur and cur[-1]['cat'] not in AWAY:
                cur.pop()
            trips.append(cur)
        cur, gap = None, 0
if cur:
    trips.append(cur)

def overlap(a0, a1, b0, b1):
    return max(0, (min(a1, b1) - max(a0, b0)).days + 1)

out = []
for t in trips:
    first, last = date.fromisoformat(t[0]['date']), date.fromisoformat(t[-1]['date'])
    leave, back = first - timedelta(days=1), last  # evening of first night → morning after last night
    areas = Counter(); countries = Counter()
    for n in t:
        if n.get('area') and n['cat'] in ('foreign', 'domestic') and not n['inferred']:
            areas[metro.get((n['area'], n.get('country', '')), n['area'])] += 1
        if n.get('country'):
            countries[n['country']] += 1
    matches = sorted(((overlap(leave, back, date.fromisoformat(k['start']), date.fromisoformat(k['end'])), k) for k in known),
                     key=lambda x: -x[0])
    best = [k for o, k in matches if o >= 2 or (o > 0 and o == matches[0][0])][:2]
    place_names = [a for a, _ in areas.most_common(3)]
    country_list = [country_names.get(c, c) for c, _ in countries.most_common() if c != HOME_CC] or ([HOME_COUNTRY] if countries else [])
    if best:
        clean = lambda k: HOME_EDGE.sub('', str(k.get('place', ''))).strip(' →')
        name = ' + '.join(dict.fromkeys(clean(k) for k in best))
        org = ' + '.join(dict.fromkeys(k.get('org', '') for k in best))
        conf = 'high' if overlap(leave, back, date.fromisoformat(best[0]['start']), date.fromisoformat(best[0]['end'])) >= 0.6 * ((back - leave).days + 1) else 'medium'
    else:
        foreign = [c for c in country_list if c != HOME_COUNTRY]
        name = (place_names[0] + (', ' + foreign[0] if foreign else '')) if place_names else (', '.join(country_list) or 'Trip')
        org = 'Personal' if all(n['cat'] == 'domestic' for n in t if n['cat'] in AWAY) else ''
        conf = 'low'
    out.append({'id': 'trip-%s' % leave.isoformat(), 'leave': leave.isoformat(), 'back': back.isoformat(),
                'nights': len(t), 'inferredNights': sum(n['inferred'] for n in t),
                'unknownNights': sum(n['cat'] == 'unknown' for n in t),
                'domesticOnly': all(n['cat'] == 'domestic' for n in t if n['cat'] in AWAY),
                'areas': place_names, 'countries': country_list, 'countriesEs': [country_es.get(c, c) for c, _ in countries.most_common() if c != HOME_CC] or ([HOME_COUNTRY_ES] if countries else []), 'suggestedName': name, 'suggestedOrg': org,
                'matchConfidence': conf, 'matchedSources': [k.get('source', '') for k in best],
                'purpose': ' + '.join(dict.fromkeys(k.get('purpose', '') for k in best if k.get('purpose'))),
                'documented': [{k2: k.get(k2, '') for k2 in ('start', 'end', 'place', 'purpose', 'org', 'lodging', 'flights', 'notes', 'confidence', 'source')} for k in best],
                'nightDates': [n['date'] for n in t]})

(work / 'trips-detected.json').write_text(json.dumps(out, ensure_ascii=False, indent=0))
print(len(out), 'trips;', Counter(t['matchConfidence'] for t in out), '; domestic-only', sum(t['domesticOnly'] for t in out))
for t in out[-14:]:
    print(t['leave'], t['back'], t['nights'], '|', t['suggestedName'][:50], '|', t['suggestedOrg'], t['matchConfidence'], '|', ', '.join(t['areas'][:3]))
