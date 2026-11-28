"""Combine every documented-trip source into one list, best source first, and drop weaker rows
that a stronger row already covers. Writes <work>/known-trips-combined.json and moves nothing.
Sources and their priority come from the config ("documentedTrips.sources", lower tier wins). Rows with
unknown dates take dates only from "documentedTrips.noteDates". Rows whose notes say CANCELLED are left out.
CSV columns: trip_start, trip_end, destination_city, destination_country, purpose, lodging, flights,
notes, confidence (see demo/documented-trips.csv). JSON sources are lists of trips already in the
combined shape (start, end, place, country, purpose, org, kind, source...).
Usage: python3 -I combine-known-trips.py <work> [<documented-trips folder>]"""
import csv, json, os, sys
from datetime import date
from pathlib import Path

CFG_PATH = Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json'))
CFG = json.loads(CFG_PATH.read_text())
DT = CFG.get('documentedTrips', {})
work = Path(sys.argv[1])
# The CSV folder: command-line argument, else "documentedTrips.dir" (relative to the config file).
ref = Path(sys.argv[2]) if len(sys.argv) > 2 else (CFG_PATH.parent / DT.get('dir', '.'))

# Dates stated explicitly in the notes of rows whose start/end columns say "unknown".
NOTE_DATES = {(d['city'], d['country']): (d['start'], d['end']) for d in DT.get('noteDates', [])}

def org_for(row, file):
    """First matching rule in documentedTrips.orgRules: "all" words, "any" word, or the source file."""
    p = (row.get('purpose') or '').lower()
    for rule in DT.get('orgRules', []):
        if 'all' in rule and all(w in p for w in rule['all']):
            return rule['org']
        if 'any' in rule and any(w in p for w in rule['any']):
            return rule['org']
        if 'file' in rule and rule['file'] == file:
            return rule['org']
    return ''

def load_csv(src, tier, status='documented'):
    name = src['file']
    out = []
    for r in csv.DictReader(open(ref / name, encoding='utf-8-sig')):
        start, end = r['trip_start'], r['trip_end']
        if start == 'unknown' or end == 'unknown':
            key = (r['destination_city'], r['destination_country'])
            if key not in NOTE_DATES:
                out.append({'undated': True, **r, 'file': name})
                continue
            start, end = NOTE_DATES[key]
        if 'CANCELLED' in (r.get('notes') or ''):
            continue
        out.append({'start': start, 'end': end, 'place': r['destination_city'].replace(' > ', ' > '),
                    'country': r['destination_country'], 'purpose': r['purpose'], 'org': org_for(r, name),
                    'lodging': r['lodging'], 'flights': r['flights'], 'notes': r['notes'],
                    'confidence': r['confidence'], 'kind': src.get('kind', 'documented trips CSV'), 'tier': tier, 'status': status,
                    'source': DT.get('sourceLabel', '') + name})
    return out

def load_json(src, tier):
    p = work / src['file']
    return [{**t, 'tier': tier} for t in json.loads(p.read_text())] if p.exists() else []

# Sources, best first (lower tier wins): CSVs in the documented-trips folder, JSON lists in the work folder.
rows = []
for src in DT.get('sources', []):
    rows += (load_csv if src.get('format', 'csv') == 'csv' else load_json)(src, src['tier'])
undated = [r for r in rows if r.get('undated')]
rows = [r for r in rows if not r.get('undated')]

def overlaps(a, b):
    return date.fromisoformat(a['start']) <= date.fromisoformat(b['end']) and date.fromisoformat(b['start']) <= date.fromisoformat(a['end'])

kept = []
for r in sorted(rows, key=lambda r: (r['tier'], r['start'])):
    if r['tier'] > 1 and any(k['tier'] < r['tier'] and overlaps(k, r) for k in kept):
        continue  # a stronger source already documents this window
    kept.append(r)
kept.sort(key=lambda r: r['start'])
# Your own corrections to documented trips (known-trip-corrections.json) win over every source.
corr_path = work / 'known-trip-corrections.json'
for c in (json.loads(corr_path.read_text()) if corr_path.exists() else []):
    for r in kept:
        if r['start'] == c['start'] and r['end'] == c['end']:  # any source tier
            r.update(c['set']); r['correctedBy'] = '%s, %s' % (c['by'], c['on'])

# Uncertain rows (documentedTrips.toConfirm, optional) go to their own list for the "Por confirmar" sheet.
tc = DT.get('toConfirm')
pending = list(csv.DictReader(open(ref / tc, encoding='utf-8-sig'))) if tc and (ref / tc).exists() else []
(work / 'known-trips-combined.json').write_text(json.dumps(kept, ensure_ascii=False, indent=0))
(work / 'trips-to-confirm.json').write_text(json.dumps({'pending': pending, 'undated': undated}, ensure_ascii=False, indent=0))
from collections import Counter
print(len(kept), 'documented trips;', dict(sorted(Counter(r['tier'] for r in kept).items())))
print('to confirm', len(pending), '· undated', len(undated))
