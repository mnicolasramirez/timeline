"""Group nights away into trips and match them to documented trips for a suggested name.
Away = foreign, domestic or transit_away; an unknown night whose inference is away also counts
(marked as inferred). A single unknown night between two away nights does not break a trip.
Re-runs respect the owner's answers (<workdir>/site-answers.json, optional): a confirmed trip keeps its
dates and its ID, a trip answered "not-a-trip" becomes a dismissed period, and a new run of nights that
overlaps either one is dropped. Trips nobody answered are re-detected from scratch on every run.
Answers saved before trips carried dates get them from this run's detection (written back to the file).
Usage: python3 -I detect-trips.py <workdir> <assets>
Output: <workdir>/trips-detected.json and <workdir>/trips-reconcile.json (what was kept, dropped, differs)"""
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

# ---------- automatic names ----------
# First choice, a route: the cities where the nights were spent (GPS nights abroad or away in the home country),
# in arrival order, without the home city of the trip's era and without repeating a city twice in a row:
# "Atlanta > Chicago". Nights whose place is a hand-entered name (a hotel, a friend's home) are skipped.
# With no such night (day trips, nights only inferred), from days.json when count-days.py has run:
# one country -> the city with most distinct days there; several -> up to three countries in arrival order;
# no presence data -> the date range (the build then keeps the suggested name instead).
# The fallback follows the description of Dawarich's trip namer; reimplemented.
days_p = work / 'days.json'
DAYS = json.loads(days_p.read_text()) if days_p.exists() else None
ERAS = json.loads((work / 'nights.json').read_text()).get('eras', [])
METRO = {k: v['metro'] for k, v in json.loads((work / 'metro-names.json').read_text()).items()}
MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']


def date_range(a, b):
    if a.year != b.year:
        return '%d %s %d – %d %s %d' % (a.day, MONTHS[a.month - 1], a.year, b.day, MONTHS[b.month - 1], b.year)
    if a.month != b.month:
        return '%d %s – %d %s %d' % (a.day, MONTHS[a.month - 1], b.day, MONTHS[b.month - 1], b.year)
    return '%d–%d %s %d' % (a.day, b.day, MONTHS[a.month - 1], a.year)


def route_name(t, home_city):
    out = []
    for n in t:
        if n['cat'] not in ('foreign', 'domestic') or n.get('inferred'):
            continue
        city = metro.get((n.get('area'), n.get('country', '')))
        if city and city != home_city and (not out or out[-1] != city):
            out.append(city)
    return ' > '.join(out)


def auto_name(leave, back, t=()):
    era = next((e for e in ERAS if e['start'] <= leave.isoformat() <= e['end']), ERAS[-1] if ERAS else {})
    home_cc, home_city = era.get('homeCountry', HOME_CC), era.get('base', '')
    r = route_name(t, home_city)
    if r:
        return r, 'route'
    if not DAYS:
        return date_range(leave, back), 'dates'
    order, city_days = [], Counter()
    d = leave
    while d <= back:
        x = DAYS['days'].get(d.isoformat())
        if x:
            order += [c for c in x['c'] if c not in order]
            for cid in x.get('cities', {}):
                city_days[(METRO.get(cid) or geo.get(cid, {}).get('cityName', ''), geo.get(cid, {}).get('countryCode', ''))] += 1
        d += timedelta(days=1)
    away = [c for c in order if c != home_cc]
    if len(away) > 1:
        return ', '.join(DAYS['countries'].get(c, c) for c in away[:3]), 'countries'
    target = away[0] if away else home_cc
    best = [(n, m) for (m, cc), n in city_days.items() if cc == target and m and not (cc == home_cc and m == home_city)]
    if best:
        top = max(n for n, _ in best)
        return next(m for (m, cc), n in city_days.items() if cc == target and n == top and m and not (cc == home_cc and m == home_city)), 'city'
    return (DAYS['countries'].get(target, target), 'country') if away else (date_range(leave, back), 'dates')


def summarize(t, leave=None, back=None, tid=None):
    first, last = date.fromisoformat(t[0]['date']), date.fromisoformat(t[-1]['date'])
    if leave is None:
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
    return ({'id': tid or 'trip-%s' % leave.isoformat(), 'leave': leave.isoformat(), 'back': back.isoformat(),
                'nights': len(t), 'inferredNights': sum(n['inferred'] for n in t),
                'unknownNights': sum(n['cat'] == 'unknown' for n in t),
                'domesticOnly': all(n['cat'] == 'domestic' for n in t if n['cat'] in AWAY),
                'areas': place_names, 'countries': country_list, 'countriesEs': [country_es.get(c, c) for c, _ in countries.most_common() if c != HOME_CC] or ([HOME_COUNTRY_ES] if countries else []), 'suggestedName': name, 'suggestedOrg': org,
                'matchConfidence': conf, 'matchedSources': [k.get('source', '') for k in best],
                'purpose': ' + '.join(dict.fromkeys(k.get('purpose', '') for k in best if k.get('purpose'))),
                'documented': [{k2: k.get(k2, '') for k2 in ('start', 'end', 'place', 'purpose', 'org', 'lodging', 'flights', 'notes', 'confidence', 'source')} for k in best],
                **dict(zip(('autoName', 'autoNameFrom'), auto_name(leave, back, t))), 'nightDates': [n['date'] for n in t]})



# ---------- reconcile with the owner's answers ----------
def D(x): return date.fromisoformat(x)
ans_path = work / 'site-answers.json'
site = json.loads(ans_path.read_text()) if ans_path.exists() else {'trips': {}}
answers = site.get('trips', {})
fresh = [summarize(t) for t in trips]
by_id = {t['id']: t for t in fresh}
backfilled, orphans = [], []
for tid, a in answers.items():
    if a.get('status') not in ('confirmed', 'not-a-trip') or (a.get('leave') and a.get('back')):
        continue
    if tid in by_id:  # an answer from before answers carried dates: take them from this run's detection
        a['leave'], a['back'] = by_id[tid]['leave'], by_id[tid]['back']
        a.setdefault('datesFrom', 'detection on the first run that stored dates')
        backfilled.append(tid)
    else:
        orphans.append(tid)
locked = {tid: a for tid, a in answers.items() if a.get('status') == 'confirmed' and a.get('leave') and a.get('back')}
dismissed = {tid: a for tid, a in answers.items() if a.get('status') == 'not-a-trip' and a.get('leave') and a.get('back')}
seq_by = {n['date']: n for n in seq}
out, dropped = [], []
for tid, a in locked.items():
    l0, b0 = D(a['leave']), D(a['back'])
    ns = [seq_by[(l0 + timedelta(days=i)).isoformat()] for i in range(1, (b0 - l0).days + 1) if (l0 + timedelta(days=i)).isoformat() in seq_by]
    if not ns:
        orphans.append(tid); continue
    out.append({**summarize(ns, l0, b0, tid), 'locked': True})
def hit(t, periods):
    return [(tid, a) for tid, a in periods.items() if D(t['leave']) < D(a['back']) and D(t['back']) > D(a['leave'])]
for t in fresh:
    if t['id'] in locked and (t['leave'], t['back']) == (locked[t['id']]['leave'], locked[t['id']]['back']):
        continue  # the same trip, already emitted from its confirmed dates
    h = hit(t, locked)
    if h:
        dropped.append({'detected': [t['leave'], t['back']], 'kept': h[0][0], 'keptDates': [h[0][1]['leave'], h[0][1]['back']], 'reason': 'overlaps a confirmed trip'}); continue
    h = hit(t, dismissed)
    if h:
        dropped.append({'detected': [t['leave'], t['back']], 'kept': h[0][0], 'keptDates': [h[0][1]['leave'], h[0][1]['back']], 'reason': 'inside a period answered "not a trip"'}); continue
    if t['id'] in locked or t['id'] in dismissed:  # same start date as an answered trip that moved: keep IDs unique
        t['id'] += '-new'
    out.append(t)
out.sort(key=lambda t: t['leave'])
if backfilled:
    ans_path.write_text(json.dumps(site, ensure_ascii=False, indent=1))
(work / 'trips-reconcile.json').write_text(json.dumps({'kept': sorted(locked), 'dismissed': sorted(dismissed), 'dropped': dropped,
    'datesBackfilled': backfilled, 'orphanAnswers': orphans}, ensure_ascii=False, indent=1))
(work / 'trips-detected.json').write_text(json.dumps(out, ensure_ascii=False, indent=0))
print(len(out), 'trips;', Counter(t['matchConfidence'] for t in out), '; domestic-only', sum(t['domesticOnly'] for t in out))
for t in out[-14:]:
    print(t['leave'], t['back'], t['nights'], '|', t['suggestedName'][:50], '|', t['suggestedOrg'], t['matchConfidence'], '|', ', '.join(t['areas'][:3]))
