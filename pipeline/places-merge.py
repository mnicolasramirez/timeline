"""Merge local names (calendar events + documented-trip CSVs) and Google Place Details into places-resolved.json.

Usage: .venv/bin/python pipeline/places-merge.py <work> <local.json> <google.json> <out.json> [ids.json]
Output: placeID -> {name, category, address, source, confidence, googleName?, googleType?, note?}

Rules:
- Google names Timeline's own guess. It is exact for the ID, but the guess can be a nearby big POI
  (mall, casino, market) for an overnight hotel stay. Local evidence (a reservation, a meeting) wins then.
- A and B agree (fuzzy name) -> high.
- A high/medium and B disagrees, or B is a bare address ("premise"/no type) -> A, confidence of A.
- B only -> B, medium; bare address -> category address, low; overnight at a non-lodging POI -> low, note "near".
"""
import json, os, re, sys, difflib

work, lp, gp, op = sys.argv[1:5]
ids = [p['placeID'] if isinstance(p, dict) else p for p in json.load(open(sys.argv[5]))] if len(sys.argv) > 5 else None
local, goog = json.load(open(lp)), json.load(open(gp))
inv = {p['placeID']: p for p in json.load(open(f'{work}/places-inventory.json'))}

CATS = [  # (category, google types) — first match on primaryType, then on types
    ('lodging', {'hotel', 'motel', 'resort_hotel', 'inn', 'bed_and_breakfast', 'hostel', 'lodging', 'guest_house',
                 'extended_stay_hotel', 'cottage', 'campground', 'budget_japanese_inn', 'farmstay', 'private_guest_room'}),
    ('airport', {'airport', 'international_airport', 'airstrip'}),
    ('transport', {'transit_station', 'train_station', 'bus_station', 'subway_station', 'ferry_terminal',
                   'transportation_service', 'heliport', 'car_rental'}),
    ('cafe', {'cafe', 'coffee_shop', 'bakery', 'tea_house', 'dessert_shop', 'ice_cream_shop', 'juice_shop'}),
    ('bar', {'bar', 'pub', 'wine_bar', 'night_club', 'cocktail_bar', 'irish_pub', 'brewpub', 'beer_garden'}),
    ('restaurant', {'restaurant', 'meal_takeaway', 'food_court', 'diner', 'steak_house', 'bar_and_grill'}),
    ('shopping', {'shopping_mall', 'department_store', 'store', 'supermarket', 'market', 'clothing_store',
                  'electronics_store', 'grocery_store', 'outlet_mall'}),
    ('office', {'corporate_office', 'coworking_space', 'office', 'business_center', 'consultant'}),
    ('venue', {'convention_center', 'event_venue', 'stadium', 'arena', 'auditorium', 'concert_hall', 'casino',
               'performing_arts_theater', 'banquet_hall', 'movie_theater', 'gym', 'sports_club', 'sports_complex'}),
    ('education', {'university', 'school', 'educational_institution', 'library', 'primary_school', 'secondary_school'}),
    ('attraction', {'tourist_attraction', 'museum', 'park', 'beach', 'zoo', 'aquarium', 'amusement_park',
                    'historical_landmark', 'national_park', 'church', 'art_gallery', 'botanical_garden', 'marina',
                    'observation_deck', 'winery', 'island', 'natural_feature', 'visitor_center', 'monument'}),
    ('government', {'local_government_office', 'government_office', 'embassy', 'city_hall', 'courthouse', 'police'}),
    ('services', {'gas_station', 'bank', 'atm', 'car_repair', 'car_wash', 'post_office', 'shipping_service',
                  'insurance_agency', 'real_estate_agency', 'telecommunications_service_provider', 'travel_agency',
                  'tour_agency', 'finance', 'service', 'laundry', 'beauty_salon', 'hair_salon', 'barber_shop',
                  'association_or_organization', 'manufacturer', 'wholesaler', 'lawyer', 'accounting'}),
    ('health', {'hospital', 'doctor', 'medical_clinic', 'dentist', 'pharmacy', 'medical_lab'}),
    ('residence', {'apartment_building', 'apartment_complex', 'housing_complex', 'condominium_complex'}),
]
ADDRESS_TYPES = {None, 'premise', 'street_address', 'subpremise', 'route', 'plus_code', 'geocode'}
LOCAL_CAT = {'lodging': 'lodging', 'restaurant': 'restaurant', 'meeting': 'meeting'}

def gcat(g):
    pt, ts = g.get('primaryType'), set(g.get('types') or [])
    if pt in ADDRESS_TYPES and not (ts - {'premise', 'street_address', 'subpremise', 'geocode', 'point_of_interest', 'establishment'}):
        # a bare address names itself with digits ("12 Example Street"); a nameless-type POI does not
        return 'address' if re.match(r'^\d', g.get('name') or '') or not g.get('name') else 'other'
    for cat, s in CATS:
        if pt in s:
            return cat
    if pt and pt.endswith('_restaurant'):
        return 'restaurant'
    if pt and pt.endswith(('_hotel', '_inn')):
        return 'lodging'
    for cat, s in CATS:
        if ts & s:
            return cat
    if any(t.endswith('_restaurant') for t in ts):
        return 'restaurant'
    return 'other'

def norm(s):
    s = re.sub(r'\b(hotel|by|hilton|the|and|&|at|an|official|resort|restaurant|by ihg)\b', ' ', (s or '').lower())
    return re.sub(r'[^a-z0-9áéíóúñü ]', ' ', s).split()

def same(a, b):
    x, y = set(norm(a)), set(norm(b))
    if not x or not y:
        return False
    return len(x & y) / min(len(x), len(y)) >= 0.5 or difflib.SequenceMatcher(None, ' '.join(sorted(x)), ' '.join(sorted(y))).ratio() > 0.75

import unicodedata
STOP = {'hotel', 'hotels', 'suites', 'suite', 'hilton', 'hampton', 'marriott', 'doubletree', 'embassy', 'garden', 'inn',
        'resort', 'airport', 'downtown', 'international', 'by', 'the', 'and', 'center', 'centre', 'street', 'avenue',
        'calle', 'piso', 'floor', 'building', 'tower', 'club', 'restaurant', 'reservation', 'lunch', 'dinner', 'group',
        'meeting', 'united', 'states', 'south', 'north', 'east', 'west', 'boulevard', 'road', 'drive'}
# Words that appear in your own calendar titles (an employer's name, say) and should not count as a name match.
STOP |= set(json.load(open(os.environ.get('TRIPS_CONFIG', 'trips.config.json'))).get('places', {}).get('extraStopWords', []))

def fold(s):
    return ''.join(c for c in unicodedata.normalize('NFD', (s or '').lower()) if unicodedata.category(c) != 'Mn')

def geo_ok(a, gaddr):
    """Cancelled hotel bookings and mis-timed events can pin a local name on the wrong place.
    Accept the local record only if one of its place words (city, street) appears in Google's address."""
    if not gaddr or not (a['category'] == 'lodging' or a.get('address')):
        return True  # a restaurant or meeting name alone carries no place words; trust the time match
    text = fold(a['name'] + ' ' + (a.get('address') or '')).replace('nyc', 'new york')
    toks = {t for t in re.findall(r'[a-z]{4,}', text) if t not in STOP}
    if not toks:
        return True
    return bool(toks & set(re.findall(r'[a-z]{4,}', fold(gaddr))))

def tidy(name):  # calendar locations can carry notes and third-party phone numbers; keep only the place
    name = re.split(r'\s+(?:or text|or call|text|call)\b', name, flags=re.I)[0]
    name = re.sub(r'\+?\d[\d\s().-]{7,}\d', '', name)
    return re.sub(r'\s{2,}', ' ', name).strip(' -,|')

out = {}
for pid in (ids or sorted(set(local) | set(goog))):
    a, g = local.get(pid), goog.get(pid)
    if a:
        a = dict(a, name=tidy(a['name']))
    gok = g and g.get('status') == 'OK' and g.get('name')
    overnight = inv.get(pid, {}).get('maxMinutes', 0) >= 480
    r = None
    if gok:
        cat = gcat(g)
        r = dict(name=g['name'], category=cat, address=g.get('address') or '', source='google', confidence='medium',
                 googleType=g.get('primaryType'))
        if cat == 'address':
            r['confidence'] = 'low'
        elif overnight and cat in ('shopping', 'venue', 'other', 'office', 'attraction', 'restaurant', 'bar'):
            r.update(confidence='low', note='overnight stay; Timeline may have picked a nearby landmark')
    if a:
        if r and same(a['name'], r['name']):
            r.update(confidence='high', source='google+' + a['source'])
        elif r and a['confidence'] == 'low' and r['confidence'] != 'low':
            r['localName'] = a['name']
        elif r and not geo_ok(a, g.get('address')):
            r['localName'] = a['name']
            r['note'] = 'local record points to another city (likely a cancelled booking); Google kept'
        elif r and re.match(r'^\d+\s', a['name']) and r['category'] != 'address':
            r['localName'] = a['name']  # the local record is only a street address; Google's POI name is better
        elif r and overnight and a['category'] != 'lodging':
            r['localName'] = a['name']  # a meal or meeting matched a place where you slept: the hotel name wins
        elif a['confidence'] in ('high', 'medium') or not r or r['confidence'] == 'low':
            gname = r['name'] if r else None
            r = dict(name=a['name'], category=LOCAL_CAT.get(a['category'], 'other'),
                     address=(g or {}).get('address') or a['address'], source=a['source'], confidence=a['confidence'])
            if gname:
                r.update(googleName=gname, note='Google (Timeline guess) disagrees; local record preferred')
    if not r and g and g.get('status') == 'NOT_FOUND':
        r = dict(name=None, category='unknown', address='', source='google', confidence='none', note='place ID obsolete')
    if r:
        out[pid] = r
json.dump(out, open(op, 'w'), indent=1, ensure_ascii=False)
import collections
print(json.dumps(dict(places=len(out), confidence=collections.Counter(v['confidence'] for v in out.values()),
                      source=collections.Counter(v['source'] for v in out.values()),
                      category=collections.Counter(v['category'] for v in out.values())), ensure_ascii=False))
