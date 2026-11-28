"""Write a synthetic Google Timeline export for the demo person (fictional): two homes with a move between
them, weekday office days, weekend outings, and a few trips by plane and by car. Same JSON as the export
Google Maps makes on an iPhone: one array of segments, each a "visit", an "activity" or a "timelinePath",
with local-time offsets. Deterministic: the same file every run.
Usage: python3 -I make-demo-export.py <out.json>"""
import json, math, random, sys
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

random.seed(7)
START, END = date(2023, 1, 2), date(2025, 6, 29)
GAP = (datetime(2025, 4, 11, 13, 0, tzinfo=ZoneInfo('Pacific/Auckland')), datetime(2025, 4, 13, 11, 0, tzinfo=ZoneInfo('Pacific/Auckland')))  # phone off

# Places: (lat, lon, time zone, semantic type). City-level points, nobody's address.
MEL, WLG, SYD, TYO, AKL, SIN = 'Australia/Melbourne', 'Pacific/Auckland', 'Australia/Sydney', 'Asia/Tokyo', 'Pacific/Auckland', 'Asia/Singapore'
P = {
    'home-a':        (-37.8000, 144.9800, MEL, 'Home'),
    'office-a':      (-37.8170, 144.9560, MEL, 'Work'),
    'cafe-a':        (-37.8090, 144.9650, MEL, 'Unknown'),
    'restaurant-a':  (-37.8130, 144.9700, MEL, 'Unknown'),
    'park-a':        (-37.8300, 144.9790, MEL, 'Unknown'),
    'airport-mel':   (-37.6690, 144.8410, MEL, 'Unknown'),
    'friends-mel':   (-37.7900, 144.9900, MEL, 'Unknown'),
    'house-coast':   (-38.5420, 143.9750, MEL, 'Unknown'),
    'home-b':        (-41.2900, 174.7700, WLG, 'Home'),
    'office-b':      (-41.2840, 174.7760, WLG, 'Work'),
    'cafe-b':        (-41.2930, 174.7790, WLG, 'Unknown'),
    'restaurant-b':  (-41.2950, 174.7820, WLG, 'Unknown'),
    'park-b':        (-41.2800, 174.7650, WLG, 'Unknown'),
    'airport-wlg':   (-41.3272, 174.8053, WLG, 'Unknown'),
    'airport-syd':   (-33.9399, 151.1753, SYD, 'Unknown'),
    'hotel-syd':     (-33.8700, 151.2070, SYD, 'Unknown'),
    'client-syd':    (-33.8650, 151.2100, SYD, 'Unknown'),
    'airport-hnd':   (35.5494, 139.7798, TYO, 'Unknown'),
    'hotel-tyo':     (35.6900, 139.7000, TYO, 'Unknown'),
    'temple-tyo':    (35.7148, 139.7967, TYO, 'Unknown'),
    'airport-akl':   (-37.0082, 174.7850, AKL, 'Unknown'),
    'hotel-akl':     (-36.8480, 174.7630, AKL, 'Unknown'),
    'client-akl':    (-36.8450, 174.7660, AKL, 'Unknown'),
    'airport-sin':   (1.3644, 103.9915, SIN, 'Unknown'),
    'hotel-sin':     (1.2900, 103.8520, SIN, 'Unknown'),
    'venue-sin':     (1.2830, 103.8600, SIN, 'Unknown'),
}
HOME_SWITCH = date(2024, 6, 30)  # flies to the new home that afternoon


def local(day, hh, mm, tz):
    return datetime.combine(day, time(hh, mm), ZoneInfo(tz))


def km(a, b):
    p, q = math.radians(a[0]), math.radians(b[0])
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 6371.0088 * 2 * math.asin(min(1, math.sqrt(h)))


def stamp(dt_, tz):
    d = dt_.astimezone(ZoneInfo(tz))
    return d.isoformat(timespec='milliseconds')


segments = []
stays = []  # (place, start, end) in order; activities are drawn between consecutive stays


def stay(place, start, end):
    if stays and stays[-1][0] != place and stays[-1][2] > start - timedelta(minutes=20):
        p0, s0, _ = stays[-1]  # leave the previous place 20 minutes before arriving here
        stays[-1] = (p0, s0, max(s0 + timedelta(minutes=5), start - timedelta(minutes=20)))
    if stays and stays[-1][0] == place:
        stays[-1] = (place, stays[-1][1], end)  # same place again: extend
    else:
        stays.append((place, start, end))


def flight(frm, to, dep, hours):
    """Visit at the departure airport, then an arrival airport visit; the gap is the flight."""
    stay(frm, dep - timedelta(hours=1, minutes=30), dep)
    arr = dep + timedelta(hours=hours)
    stay(to, arr, arr + timedelta(minutes=50))
    return arr + timedelta(minutes=50)


def home_day(day, home, office, cafe, restaurant, park, tz):
    """A day at home: office on weekdays, an outing at weekends, dinner out some Fridays."""
    wd = day.weekday()
    back = 'later'
    if wd < 5:
        stay(office, local(day, 8, 45 + random.randint(0, 10), tz), local(day, 17, 20 + random.randint(0, 25), tz))
        back = local(day, 18, 5, tz)
        if wd == 4 and random.random() < 0.5:
            stay(restaurant, local(day, 19, 10, tz), local(day, 21, 15, tz))
            back = local(day, 21, 40, tz)
    else:
        stay(cafe if wd == 5 else park, local(day, 10, random.randint(0, 40), tz), local(day, 12, 15, tz))
        back = local(day, 12, 45, tz)
    nxt = day + timedelta(days=1)
    stay(home, back, local(nxt, 9, 40, tz) if nxt.weekday() >= 5 else local(nxt, 8, 15, tz))


# Trips: (leave, back, kind). Each builds its own stays; everything else is a home day.
def trip_sydney(d0):   # work, 3 nights
    t = flight('airport-mel', 'airport-syd', local(d0, 9, 0, MEL), 1.5)
    stay('client-syd', t + timedelta(minutes=40), local(d0, 17, 30, SYD))
    for i in range(3):
        d = d0 + timedelta(days=i)
        stay('hotel-syd', local(d, 18, 15, SYD), local(d + timedelta(days=1), 8, 30, SYD))
        if i < 2:
            stay('client-syd', local(d + timedelta(days=1), 9, 0, SYD), local(d + timedelta(days=1), 17, 30, SYD))
    t = flight('airport-syd', 'airport-mel', local(d0 + timedelta(days=3), 11, 0, SYD), 1.5)
    stay('home-a', t + timedelta(minutes=45), local(d0 + timedelta(days=4), 8, 15, MEL))


def trip_tokyo(d0):    # personal, 8 nights
    t = flight('airport-mel', 'airport-hnd', local(d0, 10, 0, MEL), 10.5)
    for i in range(8):
        d = d0 + timedelta(days=i)
        start = t + timedelta(minutes=50) if i == 0 else local(d, 20, 30, TYO)
        stay('hotel-tyo', start, local(d + timedelta(days=1), 9, 0, TYO))
        if i < 7:
            stay('temple-tyo', local(d + timedelta(days=1), 10, 0, TYO), local(d + timedelta(days=1), 13, 0, TYO))
    t = flight('airport-hnd', 'airport-mel', local(d0 + timedelta(days=8), 10, 0, TYO), 10.5)
    stay('home-a', t + timedelta(minutes=45), local(d0 + timedelta(days=9), 8, 15, MEL))


def trip_coast(d0):    # personal road trip, 2 nights, by car
    stay('house-coast', local(d0, 11, 30, MEL), local(d0 + timedelta(days=2), 10, 0, MEL))
    stay('home-a', local(d0 + timedelta(days=2), 12, 30, MEL), local(d0 + timedelta(days=3), 8, 15, MEL))


def trip_auckland(d0, home, airport, tz, nights=3):  # work: abroad from the first home, domestic from the second
    t = flight(airport, 'airport-akl', local(d0, 7, 30, tz), 3.2 if tz == MEL else 1.0)
    stay('client-akl', t + timedelta(minutes=40), local(d0, 17, 30, AKL))
    for i in range(nights):
        d = d0 + timedelta(days=i)
        stay('hotel-akl', local(d, 18, 10, AKL), local(d + timedelta(days=1), 8, 20, AKL))
        if i < nights - 1:
            stay('client-akl', local(d + timedelta(days=1), 9, 0, AKL), local(d + timedelta(days=1), 17, 30, AKL))
    t = flight('airport-akl', airport, local(d0 + timedelta(days=nights), 12, 0, AKL), 3.6 if tz == MEL else 1.0)
    stay(home, t + timedelta(minutes=40), local(d0 + timedelta(days=nights + 1), 8, 15, tz))


def trip_melbourne(d0):  # holidays back in the old city: abroad now; stays with friends near the old home
    t = flight('airport-wlg', 'airport-mel', local(d0, 9, 0, WLG), 4.0)
    for i in range(13):
        d = d0 + timedelta(days=i)
        start = t + timedelta(minutes=60) if i == 0 else local(d, 19, 0, MEL)
        stay('friends-mel', start, local(d + timedelta(days=1), 10, 0, MEL))
        if i < 12:
            stay('park-a' if i % 2 else 'cafe-a', local(d + timedelta(days=1), 11, 0, MEL), local(d + timedelta(days=1), 14, 0, MEL))
    t = flight('airport-mel', 'airport-wlg', local(d0 + timedelta(days=13), 12, 0, MEL), 3.2)
    stay('home-b', t + timedelta(minutes=40), local(d0 + timedelta(days=14), 8, 15, WLG))


def trip_singapore(d0):  # work conference, 4 nights
    t = flight('airport-wlg', 'airport-sin', local(d0, 10, 30, WLG), 11.0)
    for i in range(4):
        d = d0 + timedelta(days=i)
        start = t + timedelta(minutes=50) if i == 0 else local(d, 18, 30, SIN)
        stay('hotel-sin', start, local(d + timedelta(days=1), 8, 30, SIN))
        if i < 3:
            stay('venue-sin', local(d + timedelta(days=1), 9, 0, SIN), local(d + timedelta(days=1), 17, 45, SIN))
    t = flight('airport-sin', 'airport-wlg', local(d0 + timedelta(days=4), 22, 0, SIN), 10.0)  # overnight flight
    stay('home-b', t + timedelta(minutes=40), local(d0 + timedelta(days=5) + timedelta(days=1), 8, 15, WLG))


def move(d0):  # morning in the old home, afternoon flight, first night in the new home
    t = flight('airport-mel', 'airport-wlg', local(d0, 13, 0, MEL), 3.2)
    stay('home-b', t + timedelta(minutes=40), local(d0 + timedelta(days=1), 8, 15, WLG))


TRIPS = {  # leave date -> (builder, days until the next ordinary day)
    date(2023, 3, 14): (trip_sydney, 4),
    date(2023, 7, 1): (trip_tokyo, 9),
    date(2023, 10, 20): (trip_coast, 3),
    date(2024, 2, 5): (lambda d: trip_auckland(d, 'home-a', 'airport-mel', MEL), 4),
    HOME_SWITCH: (move, 1),
    date(2024, 9, 10): (lambda d: trip_auckland(d, 'home-b', 'airport-wlg', WLG), 4),
    date(2024, 12, 20): (trip_melbourne, 14),
    date(2025, 3, 5): (trip_singapore, 6),
}

stay('home-a', local(START - timedelta(days=1), 18, 0, MEL), local(START, 8, 15, MEL))
d = START
while d <= END:
    if d in TRIPS:
        build, skip = TRIPS[d]
        build(d)
        d += timedelta(days=skip)
        continue
    if d < HOME_SWITCH:
        home_day(d, 'home-a', 'office-a', 'cafe-a', 'restaurant-a', 'park-a', MEL)
    else:
        home_day(d, 'home-b', 'office-b', 'cafe-b', 'restaurant-b', 'park-b', WLG)
    d += timedelta(days=1)

# Stays -> segments: a visit per stay; between stays an activity (mode from distance and time) plus a path.
for i, (pl, s, e) in enumerate(stays):
    lat, lon, tz, sem = P[pl]
    segments.append({'startTime': stamp(s, tz), 'endTime': stamp(e, tz), 'visit': {
        'hierarchyLevel': '0', 'probability': '%.6f' % (0.8 + random.random() * 0.19),
        'topCandidate': {'placeID': 'demo-' + pl, 'semanticType': sem, 'probability': '%.6f' % (0.7 + random.random() * 0.29),
                         'placeLocation': 'geo:%.6f,%.6f' % (lat, lon)}}})
    if i + 1 < len(stays):
        nxt, ns, _ = stays[i + 1]
        a, b = P[pl], P[nxt]
        dist = km(a, b) * 1000
        hours = (ns - e).total_seconds() / 3600
        mode = 'flying' if dist > 150000 and hours < 18 and dist / max(hours, 0.1) > 200000 else 'walking' if dist < 1500 else 'in passenger vehicle'
        segments.append({'startTime': stamp(e, tz), 'endTime': stamp(ns, b[2]), 'activity': {
            'start': 'geo:%.6f,%.6f' % (a[0], a[1]), 'end': 'geo:%.6f,%.6f' % (b[0], b[1]),
            'distanceMeters': '%.6f' % (dist * (1.0 if mode == 'flying' else 1.25)),
            'topCandidate': {'type': mode, 'probability': '%.6f' % (0.6 + random.random() * 0.39)}}})
        if mode != 'flying':
            mins = max(2, int((ns - e).total_seconds() / 60))
            segments.append({'startTime': stamp(e, tz), 'endTime': stamp(ns, b[2]), 'timelinePath': [
                {'point': 'geo:%.6f,%.6f' % (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f), 'durationMinutesOffsetFromStartTime': str(int(mins * f))}
                for f in (0.1, 0.5, 0.9)]})


def in_gap(seg):
    s = datetime.fromisoformat(seg['startTime'])
    return GAP[0] <= s <= GAP[1]


segments = [x for x in segments if not in_gap(x)]
segments.sort(key=lambda x: datetime.fromisoformat(x['startTime']).astimezone(timezone.utc))
with open(sys.argv[1], 'w') as f:
    json.dump(segments, f, ensure_ascii=False, indent=1)
print(len(segments), 'segments,', len(stays), 'stays,', START, '→', END)
