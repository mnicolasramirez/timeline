"""First run: create the empty "previous refresh" that pipeline/refresh.sh merges a first export into.

Writes <home>/work-2000-01-01/ with empty site assets, an empty saved state, empty correction files and an
empty previous export, so the first refresh treats every record in the export as new. Refuses to run when
the folder already has a work-* folder (it would not be a first run).
Usage: python3 -I init-workdir.py <trips home>"""
import json, sys
from pathlib import Path

home = Path(sys.argv[1])
if any(home.glob('work-20??-??-??*')):
    sys.exit('There is already a work folder in %s: this is not a first run.' % home)
w = home / 'work-2000-01-01'
a = w / 'assets-refreshed'
(a / 'paths').mkdir(parents=True)

def js(name, var, value):
    (a / name).write_text('window.%s=%s;\n' % (var, json.dumps(value, ensure_ascii=False, separators=(',', ':'))))

js('history.js', 'TIMELINE_HISTORY', {
    'source': 'Google Timeline JSON export',
    'spatialCellMethod': {
        'resolutionDegrees': 0.1, 'grain': 'year plus rounded latitude/longitude',
        'countMeaning': 'coordinate observations from visit centers, activity endpoints, and path points; overlapping layers are counted separately, not distinct visits',
        'dateMeaning': 'source record start-date substring, preserving its represented date; year derives from that same date',
        'locationMeaning': 'Approximate recorded areas, including travel paths and pass-throughs. Does not verify visits or destinations.'}})
js('detail.js', 'TIMELINE_DETAIL', {
    'visits': [], 'cities': [], 'pathYears': [],
    'method': 'Original visit candidate coordinates, six decimals. City labels are the nearest GeoNames populated place within 80 km, matched locally. They are approximate area labels, not venue identities.'})
js('geography.js', 'TIMELINE_GEOGRAPHY', {})
(a / 'movements.json').write_text(json.dumps({'records': []}))
(w / 'state-rev6.json').write_text(json.dumps({'version': 1, 'revision': 0, 'reviews': {}, 'trips': [], 'placeNames': {}}, indent=1))
(w / 'night-overrides.json').write_text('{}\n')
(w / 'known-trip-corrections.json').write_text('[]\n')
(w / 'empty-export.json').write_text('[]\n')
print('Created', w)
