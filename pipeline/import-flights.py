#!/usr/bin/env python3
"""Flight register from your own records (booking and boarding-pass emails exported to CSV), for the site build.

Usage: import-flights.py <workdir> <geonames dir>
Reads the config's "flights" key (optional; without it the step writes nothing and the site keeps GPS flights only):
  "flights": {
    "register":    ["my-flights/flights.csv"],          # main register: one row per flight leg
    "aliases":     ["my-flights/other-mailbox.csv"],    # optional: same columns, used only for codeshare numbers
    "corrections": "my-flights/corrections.json" # optional: your decisions (see the README)
  }
CSV columns (header row): date_local, flight_no, marketing_airline, operating_airline, from_iata, to_iata,
sched_dep_local, sched_arr_local, aircraft, cabin, status, ... (other columns are ignored and never copied).
status: flown, unknown, changed or cancelled. Changed and cancelled rows are never loaded; unknown rows are used
only when a GPS flight confirms them (the build decides).

Writes <workdir>/flight-register.json: each usable row with IATA codes, the scheduled departure and arrival as
local ISO times with the airport's UTC offset (time zones from the GeoNames city nearest the airport), and the
scheduled block time in minutes. Airport coordinates come from the config's airports file.
Nothing from the email itself (subject, sender, booking code, cabin) is written.
"""
import csv
import json
import math
import os
import re
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

FIELDS = ['date_local', 'flight_no', 'marketing_airline', 'operating_airline', 'from_iata', 'to_iata', 'sched_dep_local', 'sched_arr_local', 'aircraft', 'status']


def km(a, b):
    r = math.radians
    p, q = r(a[0]), r(b[0])
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(r(b[1] - a[1]) / 2) ** 2
    return 6371.0088 * 2 * math.asin(min(1, math.sqrt(h)))


def norm_no(s):
    """'EX 061' -> 'EX 61'; '' stays ''."""
    m = re.match(r'^\s*([A-Z0-9]{2})\s*0*(\d{1,4})\s*$', (s or '').upper())
    return '%s %s' % (m.group(1), m.group(2)) if m else (s or '').strip().upper()


def read_csv(p):
    with open(p, newline='', encoding='utf-8-sig') as fh:
        return [{k: (r.get(k) or '').strip() for k in FIELDS} for r in csv.DictReader(fh)]


def main():
    work, ref = Path(sys.argv[1]), Path(sys.argv[2])
    cfg_path = Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json')).resolve()
    cfg = json.loads(cfg_path.read_text())
    fc = cfg.get('flights') or {}
    out = work / 'flight-register.json'
    if not fc.get('register'):
        if out.exists():
            out.unlink()
        print('No "flights" register in the config: GPS flights only.')
        return
    at = lambda p: (cfg_path.parent / os.path.expanduser(p)).resolve()
    air = json.loads(at(cfg['airports']).read_text()) if cfg.get('airports') else {}
    air.pop('_note', None)

    # Time zone of each airport: the GeoNames city (cities15000) nearest to it.
    cities = []
    with open(ref / 'cities15000.txt', encoding='utf-8') as fh:
        for line in fh:
            c = line.rstrip('\n').split('\t')
            if len(c) > 17 and c[17]:
                cities.append((float(c[4]), float(c[5]), c[17]))
    tz_cache = {}

    def tz_of(code):
        if code not in tz_cache:
            a = air.get(code)
            tz_cache[code] = min(cities, key=lambda c: km((a[0], a[1]), (c[0], c[1])))[2] if a and cities else None
        return tz_cache[code]

    corr = json.loads(at(fc['corrections']).read_text()) if fc.get('corrections') and at(fc['corrections']).exists() else {}
    rows = []
    for p in fc['register']:
        for r in read_csv(at(p)):
            r['src'] = 'register'
            rows.append(r)
    # Corrections: "set" changes fields of matching rows, "add" appends rows (same column names).
    for s in corr.get('set', []):
        m = s.get('match', {})
        hit = [r for r in rows if all((r.get(k) or '') == v for k, v in m.items())]
        if len(hit) != 1:
            print('Correction matches %d rows (expected 1): %s' % (len(hit), m))
        for r in hit:
            r.update(s.get('set', {}))
    for a in corr.get('add', []):
        r = {k: a.get(k, '') for k in FIELDS}
        r['status'] = r['status'] or 'flown'
        r['note'] = a.get('note', '')
        r['src'] = 'correction'
        rows.append(r)

    # Codeshare numbers from the alias files: same date, route and scheduled departure (within 10 minutes), another
    # airline's number. A different departure time is another flight (a rebooking), not a codeshare.
    def mins(t):
        return int(t[:2]) * 60 + int(t[3:5]) if re.match(r'^\d\d:\d\d$', t or '') else None
    aliases = {}
    for p in fc.get('aliases', []):
        for r in read_csv(at(p)):
            if r['status'] == 'cancelled':
                continue
            n = norm_no(r['flight_no'])
            for x in rows:
                if x['date_local'] == r['date_local'] and x['from_iata'] == r['from_iata'] and x['to_iata'] == r['to_iata']:
                    xn = norm_no(x['flight_no'])
                    ta, tb = mins(r['sched_dep_local']), mins(x['sched_dep_local'])
                    if n and xn and n[:2] != xn[:2] and ta is not None and tb is not None and abs(ta - tb) <= 10:
                        aliases.setdefault(id(x), set()).add(n)

    skipped = {'changed': 0, 'cancelled': 0, 'no airport': 0, 'not flown': 0}
    out_rows = []
    for r in rows:
        st = r['status'] or 'unknown'
        if st in ('changed', 'cancelled'):
            skipped[st] += 1
            continue
        if st not in ('flown', 'unknown'):
            skipped['not flown'] += 1
            continue
        a, b = r['from_iata'].upper(), r['to_iata'].upper()
        if a not in air or b not in air:
            skipped['no airport'] += 1
            if st == 'flown':
                print('Flown row with an airport missing from the airports file: %s %s %s-%s' % (r['date_local'], r['flight_no'], a or '?', b or '?'))
            continue
        row = {'date': r['date_local'][:10], 'no': norm_no(r['flight_no']), 'airline': r['operating_airline'] or r['marketing_airline'],
               'brand': r['marketing_airline'] or r['operating_airline'],
               'from': a, 'to': b, 'status': st, 'aircraft': r['aircraft'], 'src': r['src']}
        if r.get('note'):
            row['note'] = r['note']
        if aliases.get(id(r)):
            row['aliases'] = sorted(aliases[id(r)])
        ta, tb = tz_of(a), tz_of(b)
        row['km'] = round(km(air[a][:2], air[b][:2]), 1)
        dep = arr = None
        # noon: a stand-in departure for a row with no scheduled time (dated, untimed); arrEst: the departure plus a
        # typical time for the distance (0.6 h + 800 km/h), used only when there is no scheduled arrival.
        if ta:
            row['noon'] = datetime.fromisoformat(row['date'] + 'T12:00').replace(tzinfo=ZoneInfo(ta)).isoformat(timespec='seconds')
        if re.match(r'^\d\d:\d\d$', r['sched_dep_local']) and ta:
            dep = datetime.fromisoformat('%sT%s' % (row['date'], r['sched_dep_local'])).replace(tzinfo=ZoneInfo(ta))
            row['dep'] = dep.isoformat(timespec='seconds')
            row['depLocal'] = r['sched_dep_local']
        if dep and re.match(r'^\d\d:\d\d$', r['sched_arr_local']) and tb:
            arr = datetime.fromisoformat('%sT%s' % (row['date'], r['sched_arr_local'])).replace(tzinfo=ZoneInfo(tb))
            while arr <= dep:
                arr += timedelta(days=1)
            block = round((arr - dep).total_seconds() / 60)
            if 20 <= block <= 20 * 60:
                row['arr'] = arr.isoformat(timespec='seconds')
                row['block'] = block
        start = dep or (datetime.fromisoformat(row['noon']) if 'noon' in row else None)
        if 'arr' not in row and start and tb:
            row['arrEst'] = (start + timedelta(hours=0.6 + row['km'] / 800)).astimezone(ZoneInfo(tb)).isoformat(timespec='seconds')
        out_rows.append(row)
    out_rows.sort(key=lambda r: (r['date'], r.get('dep') or ''))
    res = {'rows': out_rows, 'dropGps': corr.get('dropGps', []), 'nightNames': corr.get('nightNames', {}),
           'skipped': skipped}
    out.write_text(json.dumps(res, ensure_ascii=False, indent=1))
    n_alias = sum(1 for r in out_rows if r.get('aliases'))
    print('%d register rows usable (%d flown, %d unknown), %d with a scheduled block time, %d with codeshare aliases; skipped: %s'
          % (len(out_rows), sum(r['status'] == 'flown' for r in out_rows), sum(r['status'] == 'unknown' for r in out_rows),
             sum('block' in r for r in out_rows), n_alias, ', '.join('%s %d' % kv for kv in skipped.items() if kv[1])))


if __name__ == '__main__':
    main()
