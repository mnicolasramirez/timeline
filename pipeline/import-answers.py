"""Apply review answers to the build inputs of a work folder.
Input: the JSON downloaded from the site's Review page ("Download answers") or the filled review workbook (.xlsx).
Both use the same row IDs: night:YYYY-MM-DD, trip-…, conflict:start:end, confirm:…, confirm-undated:…, group:…
(and, in the workbook only, per-movement answers on "Detalle movimientos").

What is applied automatically:
  night ✓     -> night-overrides.json (the proposed place and type become a confirmed night)
  trip ✓      -> site-answers.json trips[id] = confirmed, with the suggested name, "for" and its dates (locked)
  conflict ✓  -> when GPS shows every night at home: known-trip-corrections.json marks the documented trip cancelled
  group ✓     -> state-rev6.json reviews for every movement in the group (the proposal in the workbook)
  movement    -> state-rev6.json review per the workbook's "Respuesta propia" (Vuelo, Auto, Caminando, Excluir)
Everything answered ✗, and every free-text note, goes to review-pending.md for a decision (nothing is guessed).
Every answer is kept in review-answers.json. Files it changes are copied first to backup-<timestamp>/.
Usage: python3 -I import-answers.py <work> <answers.json | workbook.xlsx> [--dry-run]
The workbook needs openpyxl (see the README: python3 -m venv .venv && .venv/bin/pip install openpyxl)."""
import json, math, os, shutil, sys
from datetime import date, datetime
from pathlib import Path

work, src = Path(sys.argv[1]), Path(sys.argv[2])
dry = '--dry-run' in sys.argv
today = str(date.today())
CFG = json.loads(Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json')).read_text())
OWNER = CFG.get('owner', 'the owner')  # written into saved corrections: "Confirmed by <owner> in the review"
ANSWERS_FORMAT = CFG.get('formats', {}).get('prefix', 'timeline-trips') + '-review-answers'
items = {i['id']: i for i in json.loads((work / 'review-items.json').read_text())['items']}


def load_json_answers(p):
    d = json.loads(p.read_text())
    if d.get('format') != ANSWERS_FORMAT:
        sys.exit('This JSON is not a trips review answers file.')
    return [{'id': a['id'], 'answer': a.get('answer') or '', 'what': (a.get('what') or '').strip()} for a in d['answers']], {}


def load_xlsx_answers(p):
    from openpyxl import load_workbook
    wb = load_workbook(p, data_only=True)
    out, per_move = [], {}
    for ws in wb.worksheets:
        head = [c.value for c in ws[1]]
        if ws.title == 'Detalle movimientos':
            k = head.index('Respuesta propia (opcional)')
            for row in ws.iter_rows(min_row=2, values_only=True):
                if row[0] and row[k]:
                    per_move[row[0]] = str(row[k]).strip()
            continue
        if '✓ Sí' not in head:
            continue
        y, n, w = head.index('✓ Sí'), head.index('✗ No'), head.index('Qué pasó (si es No)')
        for row in ws.iter_rows(min_row=2, values_only=True):
            if not row[0]:
                continue
            yes, no, what = row[y], row[n], (str(row[w]).strip() if row[w] else '')
            ans = 'no' if no else 'yes' if yes else ''
            if ans or what:
                out.append({'id': str(row[0]), 'answer': ans, 'what': what})
    return out, per_move


answers, per_move = load_xlsx_answers(src) if src.suffix.lower() == '.xlsx' else load_json_answers(src)
answers = [a for a in answers if a['answer'] or a['what']]

# --- current build inputs ----------------------------------------------------
def read(name, default):
    p = work / name
    return json.loads(p.read_text()) if p.exists() else default

overrides = read('night-overrides.json', {})
site = read('site-answers.json', {'trips': {}})
site.setdefault('trips', {})
corrections = read('known-trip-corrections.json', [])
state = read('state-rev6.json', None)
history = read('review-answers.json', {})


def js(p):
    s = p.read_text(); return json.loads(s[s.index('{'):].strip().rstrip(';'))

geo = js(work / 'assets-refreshed' / 'geography.js')


def country_near(lat, lon):
    best, bd = '', 150.0
    for g in geo.values():
        p, q = math.radians(lat), math.radians(g['lat'])
        h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(g['lon'] - lon) / 2) ** 2
        d = 12742.0176 * math.asin(min(1, math.sqrt(h)))
        if d < bd:
            bd, best = d, g.get('countryCode', '')
    return best


applied, pending, unknown = [], [], []
now = datetime.now().isoformat(timespec='seconds')
for a in answers:
    i = items.get(a['id'])
    history[a['id']] = {'answer': a['answer'], 'what': a['what'], 'on': today, 'from': src.name}
    if not i:
        unknown.append(a); continue
    kind = i['sheet']
    if a['answer'] != 'yes':
        pending.append((i, a)); continue
    listed = bool(a['what'])
    if listed:
        pending.append((i, a))  # a yes with a note: applied, and the note is listed too
    if kind == 'nights':
        inf = json.loads((work / 'night-inferences.json').read_text())
        r = next((x for x in inf if x['date'] == i['date']), None)
        country = country_near(r['refLat'], r['refLon']) if r and r.get('refLat') is not None else ''
        overrides[i['date']] = {'category': i['category'], 'area': i['place'], 'country': country,
                                'reason': 'Confirmed by %s in the review (%s, %s).' % (OWNER, src.name, today), 'caseId': 'review:' + i['id']}
        applied.append('Night %s confirmed: %s' % (i['date'], i['place']))
    elif kind == 'trips':
        name = i['name']
        # leave/back lock the trip: later refreshes keep these dates and drop overlapping detections (detect-trips.py)
        site['trips'][i['id']] = {**site['trips'].get(i['id'], {}), 'status': 'confirmed', 'name': name, 'org': i['org'] or '',
                                  'leave': i['leave'], 'back': i['back'], **({'notes': a['what']} if a['what'] else {})}
        applied.append('Trip %s confirmed: %s' % (i['leave'], name))
    elif kind == 'conflicts':
        if i['whole']:
            corrections = [c for c in corrections if not (c['start'] == i['start'] and c['end'] == i['end'] and c['set'].get('status') == 'cancelled')]
            corrections.append({'start': i['start'], 'end': i['end'], 'set': {'status': 'cancelled'}, 'by': OWNER, 'on': today,
                                'note': 'Review: GPS is right, the documented trip did not happen (%s).' % src.name})
            applied.append('Documented trip %s → %s (%s) marked as not taken' % (i['start'], i['end'], i['place']))
        else:
            applied.append('Trip %s (%s): GPS edge nights accepted, nothing to change' % (i['start'], i['place']))
    elif kind == 'confirm':
        if not listed:
            pending.append((i, a))  # adding a trip to a documented-trips CSV is a manual edit
    elif kind == 'groups':
        if state is None:
            sys.exit('state-rev6.json is missing in ' + str(work))
        g = i['group']
        for m in i['members']:
            rv = None
            if g in ('auto-flight', 'possible-flight'):
                rv = {'mode': 'flying', 'distanceMeters': m['endpointMeters'], 'exclude': False}
            elif g in ('corrupt-distance', 'over-24h', 'flight-fragment'):
                rv = {'mode': m['mode'], 'exclude': True}
            elif g == 'too-fast-walk':
                rv = {'mode': 'in passenger vehicle', 'distanceMeters': m['endpointMeters'], 'exclude': False}
            elif g in ('too-fast-other', 'minor'):
                rv = {'mode': m['mode'], 'distanceMeters': m['endpointMeters'], 'exclude': False}
            if rv and m['id'] not in state['reviews']:
                state['reviews'][m['id']] = {**rv, 'reason': 'Review group "%s" accepted by %s (%s)' % (g, OWNER, src.name), 'updatedAt': now}
        applied.append('Movement group %s accepted (%d segments)' % (g, i['count']))

MOVE = {'Vuelo': ('flying', False), 'Auto': ('in passenger vehicle', False), 'Caminando': ('walking', False), 'Excluir': (None, True)}
for mid, v in per_move.items():
    if v not in MOVE or state is None:
        continue
    mode, excl = MOVE[v]
    old = state['reviews'].get(mid, {})
    state['reviews'][mid] = {**old, **({'mode': mode} if mode else {}), 'exclude': excl, 'reason': 'Set by %s in the review workbook: %s' % (OWNER, v), 'updatedAt': now}
    applied.append('Movement %s: %s' % (mid, v))

# --- write --------------------------------------------------------------------
print('%d answers read from %s' % (len(answers), src.name))
print('%d applied, %d for a decision, %d with an unknown ID' % (len(applied), len(pending), len(unknown)))
for x in applied[:40]:
    print('  ✓ ' + x)
if dry:
    print('(dry run: nothing written)'); sys.exit(0)
stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
bk = work / ('backup-' + stamp)
bk.mkdir()
for name in ['night-overrides.json', 'site-answers.json', 'known-trip-corrections.json', 'state-rev6.json', 'review-answers.json', 'review-pending.md']:
    if (work / name).exists():
        shutil.copy2(work / name, bk / name)
(work / 'night-overrides.json').write_text(json.dumps(overrides, ensure_ascii=False, indent=1))
(work / 'site-answers.json').write_text(json.dumps(site, ensure_ascii=False, indent=1))
(work / 'known-trip-corrections.json').write_text(json.dumps(corrections, ensure_ascii=False, indent=1))
if state is not None:
    (work / 'state-rev6.json').write_text(json.dumps(state, ensure_ascii=False, indent=1))
(work / 'review-answers.json').write_text(json.dumps(history, ensure_ascii=False, indent=1))
lines = ['# Review answers that need a decision', '', 'From %s, imported %s. Each line: the row, the answer and the note given with it. Apply these by hand, after reading them.' % (src.name, today), '']
for i, a in pending:
    label = {'nights': lambda: 'Night %s → %s (proposed: %s)' % (i['evening'], i['date'], i['place']),
             'trips': lambda: 'Trip %s → %s (proposed: %s)' % (i['leave'], i['back'], i['name']),
             'conflicts': lambda: 'Documented trip %s → %s, %s' % (i['start'], i['end'], i['place']),
             'confirm': lambda: 'Possible trip: %s (%s)' % (i['city'], i['suggestion']),
             'groups': lambda: 'Movement group: %s' % i['title']}[i['sheet']]()
    lines.append('- `%s` · %s · answer: %s%s' % (i['id'], label, {'yes': '✓', 'no': '✗'}.get(a['answer'], '—'), (' · "%s"' % a['what']) if a['what'] else ''))
for a in unknown:
    lines.append('- `%s` · not in this work folder\'s review list · answer: %s · "%s"' % (a['id'], a['answer'], a['what']))
(work / 'review-pending.md').write_text('\n'.join(lines) + '\n')
print('Written to %s (backup in %s)' % (work, bk.name))
if pending or unknown:
    print('Needs a decision: %s' % (work / 'review-pending.md'))
