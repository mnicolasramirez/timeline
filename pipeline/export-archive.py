"""Full export for leaving the service one day.
1. timeline-<date>.json: Google Timeline's own on-device format (same array of segments), with your
   corrections applied in place (mode changes, automatic flights) and reconstructed flights added as
   extra activity segments. Every touched segment carries a key (config "formats.correctionKey",
   default "tripsCorrection") explaining the change;
   importers that do not know it ignore it. Untouched segments are byte-for-byte the same objects.
2. trips-archive-<date>.json: everything Google's format cannot hold - home bases, nightly
   classification, trips, flights, documented trips, saved corrections, notes and night confirmations.
The optional SQLite file holds saved notes and audit tables, if you keep any; pass "-" when there is
none and those tables are exported empty.
Usage: python3 -I export-archive.py <work> <assets> <source.json> <saved sqlite or -> <out dir>"""
import json, os, sys, sqlite3, hashlib
from datetime import date
from pathlib import Path

work, assets, source, db, out = map(Path, sys.argv[1:6])
CFG = json.loads(Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json')).read_text())
FMT = CFG.get('formats', {})
KEY = FMT.get('correctionKey', 'tripsCorrection')
PREFIX = FMT.get('prefix', 'timeline-trips')
REVIEWED = FMT.get('reviewedLabel', 'reviewed by the owner')
today = date.today().isoformat()
raw = source.read_bytes()
rows = json.loads(raw)
movements = json.loads((assets / 'movements.json').read_text())['records']
state = json.loads((work / 'state-rev6.json').read_text())
nights = json.loads((work / 'nights.json').read_text())
trips = json.loads((work / 'trips-detected.json').read_text())
known = json.loads((work / 'known-trips-combined.json').read_text())
autos = set(nights['autoFlights'])
reviews = state['reviews']

def digest(v):
    return hashlib.sha256(json.dumps(v, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()

by_id = {m['id']: m for m in movements}
changed = 0
for r in rows:
    if 'activity' not in r:
        continue
    mid = 'google-activity-' + digest(r)[:20]
    m = by_id.get(mid)
    if not m:
        continue
    rv = reviews.get(mid)
    note = None
    if rv:
        note = {'correction': REVIEWED, 'mode': rv.get('mode'), 'excludedFromTotals': bool(rv.get('exclude')), 'reason': rv.get('reason', ''), 'updatedAt': rv.get('updatedAt')}
    elif mid in autos:
        note = {'correction': 'automatic flight: impossible on the ground (distance and speed)', 'mode': 'flying'}
    elif m.get('supersededBy'):
        note = {'correction': 'replaced by reconstructed flights', 'supersededBy': m['supersededBy'], 'excludedFromTotals': True}
    if note:
        if note.get('mode') and note['mode'] != r['activity'].get('topCandidate', {}).get('type'):
            r['activity'].setdefault('topCandidate', {})['originalType'] = r['activity']['topCandidate'].get('type')
            r['activity']['topCandidate']['type'] = note['mode']
        r[KEY] = note
        changed += 1
added = 0
for m in movements:
    if not m.get('reconstructed'):
        continue
    rows.append({'startTime': m['start'], 'endTime': m['end'],
                 'activity': {'start': 'geo:%s,%s' % (m['from']['lat'], m['from']['lon']), 'end': 'geo:%s,%s' % (m['to']['lat'], m['to']['lon']),
                              'distanceMeters': str(m.get('distanceMeters') or m.get('endpointMeters') or 0),
                              'topCandidate': {'type': 'flying', 'probability': '1.000000'}},
                 KEY: {'reconstructed': True, 'flight': m.get('flight', ''), 'confirmedByUserOn': m.get('confirmedByUserOn', ''), 'replaces': m.get('replaces', '')}})
    added += 1
rows.sort(key=lambda r: r['startTime'])
out.mkdir(parents=True, exist_ok=True)
tl = out / ('timeline-%s.json' % today)
tl.write_text(json.dumps(rows, ensure_ascii=False, separators=(',', ':')))

con = sqlite3.connect('file:%s?mode=ro' % db, uri=True) if str(db) != '-' else None
def table(name):
    if con is None:
        return []
    cur = con.execute('select * from %s' % name)
    cols = [c[0] for c in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]
saved = {t: table(t) for t in ('investigation_notes', 'night_reconciliations', 'audit', 'investigation_audit', 'reconciliation_audit', 'review_batches')}
for t in ('investigation_notes', 'night_reconciliations'):
    for r in saved[t]:
        r['value'] = json.loads(r['value'])

def homes_text(eras):
    """"Home: A." or "Home bases: A until <end>, B from <start> to <end>, C from <start>." """
    if len(eras) == 1:
        return 'Home: %s.' % eras[0]['base']
    parts = []
    for i, e in enumerate(eras):
        if i == 0:
            parts.append('%s until %s' % (e['base'], e['end']))
        elif i == len(eras) - 1:
            parts.append('%s from %s' % (e['base'], e['start']))
        else:
            parts.append('%s from %s to %s' % (e['base'], e['start'], e['end']))
    return 'Home bases: %s.' % ', '.join(parts)

archive = {
    'format': PREFIX + '-archive/1', 'exportedOn': today,
    'readme': 'Companion to timeline-%s.json (Google Timeline format with corrections). Nights use the 3 a.m. rule: where a Google visit contains 03:00 local time. %s' % (today, homes_text(nights['eras'])),
    'source': {'file': source.name, 'sha256': hashlib.sha256(raw).hexdigest(), 'records': len(json.loads(raw))},
    'homeBases': nights['eras'],
    'nights': [{k: n.get(k) for k in ('date', 'category', 'base', 'area', 'country', 'reason', 'confirmed', 'flightIds') if n.get(k) not in (None, '', [])} for n in nights['nights']],
    'trips': trips,
    'documentedTrips': known,
    'savedState': {'revision': state['revision'], 'movementReviews': reviews, 'automaticFlights': sorted(autos), **saved},
}
ar = out / ('trips-archive-%s.json' % today)
ar.write_text(json.dumps(archive, ensure_ascii=False, separators=(',', ':')))
print(json.dumps({'timeline': str(tl), 'timelineMB': round(tl.stat().st_size / 1048576, 1), 'segments': len(rows), 'corrected': changed, 'reconstructedAdded': added,
                  'archive': str(ar), 'archiveMB': round(ar.stat().st_size / 1048576, 2)}))
