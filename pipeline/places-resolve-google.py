"""Google Places API (New) Place Details by placeID: gives Google's names to visited places. Paid API with a free tier.

Sends ONLY place IDs (no coordinates, no dates) to places.googleapis.com.
Key: environment variable GOOGLE_PLACES_API_KEY, or on macOS a Keychain item named in the config
("keychain": {"googlePlaces": "<service>"}), added with: security add-generic-password -a "$USER" -s <service> -w
Field mask id,displayName,primaryType,types,formattedAddress = SKU Place Details Pro
(5,000 free events/month, then USD 17 per 1,000 when checked in November 2026; check Google's pricing page).

Usage: .venv/bin/python pipeline/places-resolve-google.py <work> <ids.json> --max N [--dry-run]
Merges into <work>/places-google.json (cache: IDs already there are never re-requested).
Appends one line per run to <work>/places-google-runs.log (counts only).
"""
import json, os, subprocess, sys, time, urllib.request, urllib.error
from datetime import datetime

work, ids_path = sys.argv[1], sys.argv[2]
mx = int(sys.argv[sys.argv.index('--max') + 1])
dry = '--dry-run' in sys.argv
FIELDS = 'id,displayName,primaryType,primaryTypeDisplayName,types,formattedAddress,businessStatus'
# primaryTypeDisplayName and businessStatus are also Pro fields (same SKU, no extra cost).

cache_path = f'{work}/places-google.json'
cache = json.load(open(cache_path)) if os.path.exists(cache_path) else {}
ids = [p['placeID'] if isinstance(p, dict) else p for p in json.load(open(ids_path))]
todo = [i for i in dict.fromkeys(ids) if i not in cache]
if len(todo) > mx:
    sys.exit(f'{len(todo)} IDs to request, above --max {mx}. Nothing sent.')
print(f'{len(ids)} IDs, {len(ids) - len(todo)} cached, {len(todo)} to request')
if dry or not todo:
    sys.exit(0)

key = os.environ.get('GOOGLE_PLACES_API_KEY', '').strip()
service = json.load(open(os.environ.get('TRIPS_CONFIG', 'trips.config.json'))).get('keychain', {}).get('googlePlaces')
if not key and service:
    key = subprocess.run(['security', 'find-generic-password', '-s', service, '-w'],
                         capture_output=True, text=True).stdout.strip()
if not key:
    sys.exit('No key: set GOOGLE_PLACES_API_KEY (or a Keychain service in the config). Nothing sent.')

stats = {'ok': 0, 'not_found': 0, 'error': 0}
for i, pid in enumerate(todo, 1):
    req = urllib.request.Request(f'https://places.googleapis.com/v1/places/{pid}?languageCode=en',
                                 headers={'X-Goog-Api-Key': key, 'X-Goog-FieldMask': FIELDS})
    try:
        for attempt in range(3):  # retry network hiccups (TLS timeouts), not HTTP errors
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    d = json.load(r)
                break
            except urllib.error.HTTPError:
                raise
            except (urllib.error.URLError, TimeoutError) as e:
                if attempt == 2:
                    raise
                time.sleep(2 * (attempt + 1))
        cache[pid] = {'status': 'OK', 'name': (d.get('displayName') or {}).get('text'),
                      'primaryType': d.get('primaryType'),
                      'typeLabel': (d.get('primaryTypeDisplayName') or {}).get('text'),
                      'types': d.get('types', []), 'address': d.get('formattedAddress'),
                      'businessStatus': d.get('businessStatus'), 'returnedId': d.get('id'),
                      'fetched': datetime.now().isoformat(timespec='seconds')}
        stats['ok'] += 1
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf8', 'replace')[:300]
        if e.code == 404 or 'NOT_FOUND' in body:
            cache[pid] = {'status': 'NOT_FOUND', 'fetched': datetime.now().isoformat(timespec='seconds')}
            stats['not_found'] += 1
        else:
            stats['error'] += 1
            print(f'HTTP {e.code} on #{i}: {body}')
            if e.code in (401, 403, 429):
                break
    except (urllib.error.URLError, TimeoutError) as e:
        stats['error'] += 1
        print(f'Network error on #{i}: {e}. Stopping; cache saved, rerun resumes.')
        break
    if i % 25 == 0:
        json.dump(cache, open(cache_path, 'w'), indent=1, ensure_ascii=False)
    time.sleep(0.1)
json.dump(cache, open(cache_path, 'w'), indent=1, ensure_ascii=False)
line = f"{datetime.now().isoformat(timespec='seconds')} ids={os.path.basename(ids_path)} requested={sum(stats.values())} {stats}"
open(f'{work}/places-google-runs.log', 'a').write(line + '\n')
print(line)
