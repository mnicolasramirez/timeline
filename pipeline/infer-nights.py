"""Infer where you slept on each doubtful night of the current home era, with a confidence grade and the
evidence used. Never writes to saved state; output is a proposal to confirm in the review.

Inputs: night-context.json, nights.json, known-trips-*.json, calendar-travel-events.json (optional).
Usage: python3 -I infer-nights.py <workdir>
Output: <workdir>/night-inferences.json and <workdir>/trip-conflicts.json"""
import json, os, sys, math, glob
from datetime import date, timedelta, datetime
from pathlib import Path

work = Path(sys.argv[1])
ctx = json.loads((work / 'night-context.json').read_text())
nights = json.loads((work / 'nights.json').read_text())
HOME = nights['policy']['home']
CFG = json.loads(Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json')).read_text())
HOME_COUNTRY = CFG['homes'][-1]['country']
HOME_KM = CFG.get('homeRadiusKm', 25)
REVIEW_FROM = date.fromisoformat(CFG.get('reviewFrom') or CFG['homes'][-1].get('from') or '0001-01-01')

known = []
for f in sorted(glob.glob(str(work / 'known-trips-*.json'))):
    for t in json.loads(Path(f).read_text()):
        if t.get('start') and t.get('end') and t.get('status') != 'cancelled':
            known.append(t)
cal_path = work / 'calendar-travel-events.json'
calendar = json.loads(cal_path.read_text()) if cal_path.exists() else []

def d(s):
    return date.fromisoformat(str(s)[:10])

def covering_trips(evening):
    """Trips whose window includes the evening (left on or before it, back after it)."""
    e = d(evening)
    return [t for t in known if d(t['start']) <= e < d(t['end'])]

def lodging_for(evening):
    e = d(evening)
    out = []
    for ev in calendar:
        if ev.get('type') != 'lodging':
            continue
        s, en = d(ev['start']), d(ev['end'])
        if s <= e < en or (ev.get('all_day') and s <= e <= en and en > s):
            out.append(ev)
    return out

def flights_around(evening):
    """Flights departing the evening (after 17:00) or arriving the next morning (before 11:00)."""
    e, m = d(evening), d(evening) + timedelta(days=1)
    out = []
    for ev in calendar:
        if ev.get('type') != 'flight' or ev.get('all_day'):
            continue
        try:
            st = datetime.fromisoformat(ev['start']); en = datetime.fromisoformat(ev['end'])
        except Exception:
            continue
        if (st.date() == e and st.hour >= 17) or (en.date() == m and en.hour < 11) or (st.date() == e and en.date() == m):
            out.append(ev)
    return out

def flights_on(day):
    return [ev for ev in calendar if ev.get('type') == 'flight' and str(ev['start'])[:10] == str(day)]

def km(a, b):
    p, q = math.radians(a[0]), math.radians(b[0])
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 6371.0088 * 2 * math.asin(min(1, math.sqrt(h)))

def hours_between(a_iso, b_iso):
    return (datetime.fromisoformat(b_iso) - datetime.fromisoformat(a_iso)).total_seconds() / 3600

def label(v):
    if not v:
        return 'sin registro'
    return '%s (%s)' % (v['area'] or 'zona sin nombre', v['country'] or '?')

def cat_for(v):
    if not v or not v['country']:
        return ''
    if v['country'] != HOME_COUNTRY:
        return 'foreign'
    return 'domestic' if v['homeKm'] > HOME_KM else 'base'


EN = [
    ('Viaje ', 'Trip '), ('Calendario, hotel: ', 'Calendar stay: '), ('Calendario, vuelo: ', 'Calendar flight: '),
    ('GPS antes: ', 'GPS before: '), (' hasta ', ' until '), (' · después: ', ' · after: '), (' desde ', ' from '),
    (' · hueco de ', ' · gap '), ('sin registro', 'no record'), ('zona sin nombre', 'unnamed area'),
    ('En vuelo (vuelo nocturno)', 'In the air (overnight flight)'),
    ('Un vuelo cruza las 3 a. m. y el calendario tiene la reserva.', 'A flight crosses 3 a.m. and the calendar has the booking.'),
    ('Un vuelo cruza las 3 a. m.; no hay reserva en el calendario.', 'A flight crosses 3 a.m.; no booking found in the calendar.'),
    ('Un hotel del calendario cubre esta noche y el GPS de un lado está fuera de casa.', 'A calendar hotel stay covers this night and GPS on one side is away from home.'),
    ('Un hotel del calendario cubre esta noche, pero el GPS antes y después está en casa: revisar si la reserva se usó.', 'A calendar hotel stay covers this night, but GPS before and after is at home: check whether it was used.'),
    ('Dentro de un viaje documentado (', 'Inside a documented trip ('), ('); el GPS está en el mismo lugar antes y después.', '); GPS is in the same place before and after.'),
    ('); el GPS muestra movimiento alrededor de la noche.', '); GPS shows movement around the night.'),
    ('Un viaje documentado cubre esta noche, pero el GPS antes y después está en casa: o las fechas del viaje están corridas un día o el registro está mal.', 'A documented trip covers this night, but GPS before and after is at home: the trip dates are off by a day or the record is wrong.'),
    ('Mismo lugar antes y después del hueco (', 'Same place before and after the gap ('), ('hueco de ', 'gap '), ('hueco desconocido', 'gap unknown'),
    ('), sin viaje ni reserva; el hueco es largo, así que no se descarta una escapada corta.', '), no trip or booking found; long gap, so a short trip cannot be ruled out.'),
    ('), sin viaje ni reserva.', '), no trip or booking found.'),
    ('Entre ', 'Between '), (' y ', ' and '), ('; lo más probable: ', '; most likely '),
    ('Lugares distintos antes y después de la noche: probablemente un día de viaje.', 'Different places before and after the night; likely a travel day.'),
    ('Sin dato', 'Unknown'), ('No hay registros de un lado de la noche.', 'No records on one side of the night.'), ('mismo lugar', 'same place'),
]
def en(text):
    for a, b in sorted(EN, key=lambda x: -len(x[0])):
        text = text.replace(a, b)
    return text

rows = []
for ep in ctx['episodes']:
    for n in ep['nights']:
        prev, nxt = n['previousVisit'], n['nextVisit']
        evening = n['evening']
        trips = covering_trips(evening)
        lodging = lodging_for(evening)
        flights = flights_around(evening)
        gap_h = hours_between(prev['end'], nxt['start']) if prev and nxt else None
        same_place = prev and nxt and km([prev['lat'], prev['lon']], [nxt['lat'], nxt['lon']]) <= 30
        evidence, place, cat, conf, why = [], '', '', 'low', ''

        for t in trips:
            evidence.append('Viaje %s → %s: %s [%s; %s]' % (t['start'], t['end'], t.get('place', ''), t.get('org', ''), t.get('source', '')))
        for ev in lodging:
            evidence.append('Calendario, hotel: %s %s → %s %s' % (ev.get('title', ''), str(ev['start'])[:10], str(ev['end'])[:10], ev.get('location', '')))
        for ev in flights:
            evidence.append('Calendario, vuelo: %s %s %s' % (ev.get('title', ''), ev.get('flight_number', ''), str(ev['start'])[:16]))
        evidence.append('GPS antes: %s hasta %s · después: %s desde %s%s' % (
            label(prev), (prev or {}).get('end', '')[:16], label(nxt), (nxt or {}).get('start', '')[:16],
            '' if gap_h is None else ' · hueco de %.0f h' % gap_h))

        overnight_flight = [ev for ev in flights if str(ev['start'])[:10] == evening and str(ev['end'])[:10] != evening]
        if n['category'] == 'transit' or overnight_flight:
            place, cat = 'En vuelo (vuelo nocturno)', 'transit_away'
            conf = 'high' if overnight_flight else 'medium'
            why = 'Un vuelo cruza las 3 a. m.' + (' y el calendario tiene la reserva.' if overnight_flight else '; no hay reserva en el calendario.')
        elif lodging:
            ev = lodging[0]
            place = (ev.get('title', '').replace('Stay at ', '') + (' · ' + ev['location'] if ev.get('location') else '')).strip(' ·')
            near = (prev and cat_for(prev) != 'base') or (nxt and cat_for(nxt) != 'base')
            cat = cat_for(prev) if prev and cat_for(prev) != 'base' else (cat_for(nxt) if nxt and cat_for(nxt) != 'base' else 'foreign')
            conf = 'high' if near else 'medium'
            why = 'Un hotel del calendario cubre esta noche' + (' y el GPS de un lado está fuera de casa.' if near else ', pero el GPS antes y después está en casa: revisar si la reserva se usó.')
        elif trips and not (prev and nxt and cat_for(prev) == 'base' and cat_for(nxt) == 'base'):
            t = trips[0]
            away = nxt if nxt and cat_for(nxt) != 'base' else prev
            place = (away and away['area'] and '%s (%s)' % (away['area'], away['country'])) or t.get('place', '')
            lodg = t.get('lodging') or ''
            if lodg and 'unknown' not in lodg.lower() and '|' not in lodg:
                place = lodg
            cat = cat_for(away) or 'foreign'
            conf = 'high' if same_place else 'medium'
            why = 'Dentro de un viaje documentado (%s); el GPS %s.' % (t.get('place', ''), 'está en el mismo lugar antes y después' if same_place else 'muestra movimiento alrededor de la noche')
        elif trips:
            t = trips[0]
            place = t.get('place', '')
            cat = 'foreign'
            conf = 'low'
            why = 'Un viaje documentado cubre esta noche, pero el GPS antes y después está en casa: o las fechas del viaje están corridas un día o el registro está mal.'
        elif prev and nxt and same_place:
            place = '%s (%s)' % (prev['area'] or 'mismo lugar', prev['country'])
            cat = cat_for(prev)
            short_gap = gap_h is not None and gap_h <= 18
            conf = 'high' if (cat == 'base' and short_gap and not flights_on(evening)) else 'medium'
            why = 'Mismo lugar antes y después del hueco (%s), sin viaje ni reserva%s.' % (
                'hueco de %.0f h' % gap_h if gap_h is not None else 'hueco desconocido', '' if short_gap else '; el hueco es largo, así que no se descarta una escapada corta')
        elif prev and nxt:
            # Moved between two different places.
            later = prev if gap_h is not None and datetime.fromisoformat(prev['end']).hour >= 20 else nxt
            place = 'Entre %s y %s; lo más probable: %s' % (label(prev), label(nxt), label(later))
            cat = cat_for(later)
            conf = 'low'
            why = 'Lugares distintos antes y después de la noche: probablemente un día de viaje.'
        else:
            place, cat, conf, why = 'Sin dato', '', 'low', 'No hay registros de un lado de la noche.'

        ref = None
        if cat in ('foreign', 'domestic'):
            ref = next((v for v in (nxt, prev) if v and cat_for(v) == cat), None)
        elif cat == 'base':
            ref = next((v for v in (prev, nxt) if v and cat_for(v) == 'base'), None)
        rows.append({'refLat': ref['lat'] if ref else None, 'refLon': ref['lon'] if ref else None,
                     'night': '%s → %s' % (evening, n['date']), 'evening': evening, 'date': n['date'],
                     'episode': ep['id'], 'sourceCategory': n['category'], 'inferredPlace': place,
                     'inferredCategory': cat, 'confidence': conf, 'rationale': why, 'evidence': evidence,
                     'placeEn': en(place), 'rationaleEn': en(why), 'evidenceEn': [en(e) for e in evidence]})

# Conflicts: documented trips whose nights GPS calls "base" (possible hidden trips or wrong dates).
by_date = {n['date']: n for n in nights['nights']}
conflicts = []
for t in known:
    s, e = d(t['start']), d(t['end'])
    if s < REVIEW_FROM:
        continue
    base_nights = []
    x = s
    while x < e:
        morning = str(x + timedelta(days=1))
        n = by_date.get(morning)
        if n and n['category'] == 'base':
            base_nights.append(morning)
        x += timedelta(days=1)
    total = (e - s).days
    if base_nights and total:
        conflicts.append({'trip': t, 'nights': total, 'baseNights': base_nights})

(work / 'night-inferences.json').write_text(json.dumps(rows, ensure_ascii=False, indent=0))
(work / 'trip-conflicts.json').write_text(json.dumps(conflicts, ensure_ascii=False, indent=0))
from collections import Counter
print('nights', len(rows), Counter(r['confidence'] for r in rows), Counter(r['inferredCategory'] for r in rows))
print('calendar events used', len(calendar), '· known trips', len(known), '· trip/GPS conflicts', len(conflicts))
for c in conflicts[:12]:
    print('  conflict', c['trip']['start'], c['trip']['end'], c['trip'].get('place'), '-> base nights', len(c['baseNights']), 'of', c['nights'])
