"""Small checks for refresh.sh. Plain-language output; exit codes drive the shell script.
Usage:
  refresh-helper.py newest <downloads dir>          -> prints the newest Timeline*.json (by modification time)
  refresh-helper.py check <new.json> <sources dir>  -> exit 0 and prints the new data end date if the file is newer
                                                       exit 3 = already imported, 4 = not newer, 5 = not a Timeline export
  refresh-helper.py summary <work> <previous work>  -> prints the summary block
  refresh-helper.py config <dotted.key> [default]   -> prints a value from $TRIPS_CONFIG (lists joined by spaces)
  refresh-helper.py path <dotted.key> [default]     -> same, as a path resolved against the config file's folder
"""
import hashlib, json, os, sys
from datetime import datetime, timezone
from pathlib import Path


def newest(folder):
    files = sorted(Path(folder).glob('Timeline*.json'), key=lambda p: p.stat().st_mtime, reverse=True)
    if not files:
        sys.exit(1)
    print(files[0])


def sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def data_end(p):
    rows = json.loads(Path(p).read_bytes())
    if not isinstance(rows, list) or not rows or 'startTime' not in rows[0]:
        raise ValueError('not a Timeline export')
    best = None
    for r in rows:
        e = r.get('endTime') or r.get('startTime')
        if not e:
            continue
        d = datetime.fromisoformat(e.replace('Z', '+00:00'))
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        if best is None or d > best[0]:
            best = (d, e)
    return best


def check(new, sources):
    srcs = sorted(Path(sources).glob('*.json'))
    h = sha(new)
    for s in srcs:
        if s.stat().st_size == Path(new).stat().st_size and sha(s) == h:
            print(s.name)
            sys.exit(3)
    try:
        new_end = data_end(new)
    except Exception:
        sys.exit(5)
    if srcs:
        last_end = data_end(srcs[-1])
        if new_end[0] <= last_end[0]:
            print('%s|%s' % (new_end[1][:10], last_end[1][:10]))
            sys.exit(4)
    print(new_end[1][:10])


def js(p):
    s = Path(p).read_text()
    return json.loads(s[s.index('{'):].strip().rstrip(';'))


def summary(work, prev):
    work, prev = Path(work), Path(prev)
    rec = json.loads((work / 'assets-refreshed' / 'import-receipt.json').read_text())
    hist = js(work / 'assets-refreshed' / 'history.js')
    end = hist['dateRange']['displayEnd'][:10]
    d = datetime.fromisoformat(end)
    months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    trips = json.loads((work / 'trips-detected.json').read_text())
    old_trips = {t['id'] for t in json.loads((prev / 'trips-detected.json').read_text())} if (prev / 'trips-detected.json').exists() else set()
    new_trips = [t for t in trips if t['id'] not in old_trips]
    inf = json.loads((work / 'night-inferences.json').read_text())
    old_inf = {r['date'] for r in json.loads((prev / 'night-inferences.json').read_text())} if (prev / 'night-inferences.json').exists() else set()
    new_inf = [r for r in inf if r['date'] not in old_inf]
    if '--answers' not in sys.argv:
        print('  Records added:   %s (%s removed by Google)' % (format(rec.get('added', 0), ','), rec.get('removed', 0)))
    print('  Data through:    %s %d, %d' % (months[d.month - 1], d.day, d.year))
    print('  New trips:       %d' % len(new_trips))
    for t in sorted(new_trips, key=lambda t: t['leave'])[-8:]:
        print('                   · %s → %s  %s' % (t['leave'], t['back'], t['suggestedName']))
    rc = work / 'trips-reconcile.json'
    if rc.exists():
        r = json.loads(rc.read_text())
        print('  Your trips:      %d confirmed kept as you confirmed them%s' % (len(r['kept']), ', %d dismissed periods kept' % len(r['dismissed']) if r['dismissed'] else ''))
        for x in r['dropped'][:8]:
            if x['detected'] != x['keptDates']:
                print('                   · GPS now reads %s → %s; kept %s → %s (%s)' % (x['detected'][0], x['detected'][1], x['keptDates'][0], x['keptDates'][1], x['reason']))
        if r['orphanAnswers']:
            print('  Answers with no trip to attach to: %s (see trips-reconcile.json)' % ', '.join(r['orphanAnswers'][:5]))
    print('  Doubtful nights: %d in total, %d new' % (len(inf), len(new_inf)))
    resolved = work / 'places-resolved.json'
    if resolved.exists():
        known = json.loads(resolved.read_text())
        detail = js(work / 'assets-refreshed' / 'detail.js')
        unnamed = {v.get('placeID') for v in detail['visits'] if v.get('placeID') and v['placeID'] not in known}
        if unnamed:
            print('  Places without a name yet: %d (new places since the last naming run)' % len(unnamed))


def config_value(key, default=''):
    cfg_path = Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json'))
    v = json.loads(cfg_path.read_text())
    for k in key.split('.'):
        v = v.get(k) if isinstance(v, dict) else None
    if v is None or v == '':
        return default, cfg_path
    return (' '.join(map(str, v)) if isinstance(v, list) else str(v)), cfg_path


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd in ('config', 'path'):
        v, cfg_path = config_value(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else '')
        if cmd == 'path' and v and v != '-':
            v = str((cfg_path.parent / os.path.expanduser(v)).resolve())
        print(v)
        sys.exit(0)
    if cmd == 'newest':
        newest(sys.argv[2])
    elif cmd == 'check':
        check(sys.argv[2], sys.argv[3])
    elif cmd == 'summary':
        summary(sys.argv[2], sys.argv[3])
