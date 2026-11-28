"""Build the review workbook you fill by hand. Spanish labels; home wording comes from config "review.labels".
Every row carries a hidden stable ID so answers can be re-imported.
Usage: <venv>/python -I build-excel.py <workdir> <assets> <out.xlsx>"""
import json, os, sys
from datetime import date
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter

work, assets, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
CFG = json.loads(Path(os.environ.get('TRIPS_CONFIG', 'trips.config.json')).read_text())
RV = CFG.get('review', {})
LBL = {'base': 'Casa', 'domestic': 'En el país, fuera de la ciudad', 'returnEs': 'volviste a casa', 'returnEn': 'came back home', **RV.get('labels', {})}
REVIEW_FROM = CFG.get('reviewFrom') or CFG['homes'][-1].get('from') or ''
inf = json.loads((work / 'night-inferences.json').read_text())
trips = json.loads((work / 'trips-detected.json').read_text())
conflicts = json.loads((work / 'trip-conflicts.json').read_text())
moves = json.loads((assets / 'movements.json').read_text())['records']
state = json.loads((work / 'state-rev6.json').read_text())
nights_meta = json.loads((work / 'nights.json').read_text())
autos = set(nights_meta['autoFlights'])
# Rows already answered (review-answers.json) or trips already confirmed (site-answers.json) stay out of the
# workbook and the site's Review page; review-pending.md lists anything still open from them.
_hist = json.loads((work / 'review-answers.json').read_text()) if (work / 'review-answers.json').exists() else {}
_site = json.loads((work / 'site-answers.json').read_text()).get('trips', {}) if (work / 'site-answers.json').exists() else {}
def answered(i):
    h = _hist.get(i) or {}
    return h.get('answer') in ('yes', 'no') or _site.get(i, {}).get('status') in ('confirmed', 'not-a-trip')
SKIPPED = {}
def skip(i, sheet_name):
    if answered(i):
        SKIPPED[sheet_name] = SKIPPED.get(sheet_name, 0) + 1
        return True
    return False

CAT = {'base': LBL['base'], 'domestic': LBL['domestic'], 'foreign': 'Exterior',
       'transit_away': 'En vuelo / tránsito', '': 'Sin dato'}
CONF = {'high': 'Alta', 'medium': 'Media', 'low': 'Baja'}
MODE = {'in passenger vehicle': 'auto', 'walking': 'caminando', 'flying': 'vuelo', 'unknown': 'desconocido',
        'cycling': 'bicicleta', 'in bus': 'bus', 'in subway': 'metro', 'in train': 'tren', 'running': 'corriendo'}
MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

def fecha(iso):
    x = date.fromisoformat(iso[:10]); return '%d %s %d' % (x.day, MESES[x.month - 1], x.year)

HEAD = PatternFill('solid', fgColor='1F3A2E'); HFONT = Font(bold=True, color='FFFFFF')
YOU = PatternFill('solid', fgColor='FFF4CC'); YOUH = PatternFill('solid', fgColor='B8860B')
FILL = {'Alta': PatternFill('solid', fgColor='D9EAD3'), 'Media': PatternFill('solid', fgColor='FCE8B2'), 'Baja': PatternFill('solid', fgColor='F4CCCC')}
thin = Border(bottom=Side(style='thin', color='DDDDDD'))
wrap = Alignment(wrap_text=True, vertical='top')

wb = Workbook()

def sheet(title, columns, rows, answer_cols, validations, conf_col=None, first=False):
    ws = wb.active if first else wb.create_sheet()
    ws.title = title
    ws.append([c[0] for c in columns])
    for i, (name, width) in enumerate(columns, 1):
        cell = ws.cell(row=1, column=i)
        mine = name in answer_cols
        cell.fill, cell.font = (YOUH if mine else HEAD), HFONT
        cell.alignment = Alignment(wrap_text=True, vertical='center')
        ws.column_dimensions[get_column_letter(i)].width = width
    for r in rows:
        ws.append(r)
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.alignment, c.border = wrap, thin
            if columns[c.column - 1][0] in answer_cols:
                c.fill = YOU
            if conf_col and columns[c.column - 1][0] == conf_col and c.value in FILL:
                c.fill = FILL[c.value]
    ws.freeze_panes = 'C2'
    ws.auto_filter.ref = ws.dimensions
    ws.row_dimensions[1].height = 34
    for col_name, options in validations.items():
        idx = [c[0] for c in columns].index(col_name) + 1
        dv = DataValidation(type='list', formula1='"%s"' % ','.join(options), allow_blank=True)
        ws.add_data_validation(dv)
        dv.add('%s2:%s%d' % (get_column_letter(idx), get_column_letter(idx), max(2, len(rows) + 1)))
    ws.column_dimensions['A'].hidden = True
    return ws

def _js(p):
    t = p.read_text(); return json.loads(t[t.index('{'):].strip().rstrip(';'))

# Same rows, in English, for the site's Review page: <work>/review-items.json, same IDs.
REVIEW = []

TICK = {'✓ Sí', '✗ No', 'Qué pasó (si es No)'}
TICKV = {'✓ Sí': ['✓'], '✗ No': ['✗']}

# --- How to use -------------------------------------------------------------
ws = wb.active; ws.title = 'Cómo usar'
lines = [
    ('Revisión de Trips · %s' % fecha(str(date.today())), True),
    ('Datos de Google Timeline hasta el %s. Todo lo de este archivo es una propuesta: nada se aplica hasta que lo confirmes.' % fecha(_js(assets / 'history.js')['dateRange']['displayEnd']), False),
    ('', False),
    ('Qué completar: solo las columnas amarillas. Lo demás es contexto.', True),
    ('En cada fila: marca ✓ en "✓ Sí" si la sugerencia es correcta, o ✗ en "✗ No" si no lo es, y en ese caso cuenta qué pasó con tus palabras en "Qué pasó (si es No)". Cada celda de tick tiene un desplegable.', False),
    ('· Noches: una fila por noche sin ubicación clara' + (' (desde %s %s)' % (MESES[int(REVIEW_FROM[5:7]) - 1], REVIEW_FROM[:4]) if REVIEW_FROM else '') + '. La columna "En el sitio" indica las que ya cuentan en el mapa y las estadísticas de forma tentativa (confianza alta), sujetas a tu revisión.', False),
    ('· Viajes: viajes detectados a partir de tus noches fuera, desde %s. ✓' % _js(assets / 'history.js')['dateRange']['displayStart'][:4] + ' confirma el nombre sugerido y para quién fue.', False),
    ('· Viajes vs GPS: viajes documentados en los que el GPS dice que dormiste en casa. ✓ = el GPS tiene razón.', False),
    ('· Por confirmar: viajes posibles de tu búsqueda. ✓ = la sugerencia de la columna "Sugerencia" es correcta.', False),
    ('· Movimientos: errores de Google agrupados por tipo. ✓ = aceptar la propuesta para todo el grupo; el detalle está en Detalle movimientos.', False),
    ('', False),
    ('Confianza: Alta = dos fuentes coinciden (viaje documentado, hotel o vuelo en calendario, y GPS). Media = una fuente o GPS consistente. Baja = señales contradictorias o falta información.', False),
    ('Las noches se cuentan como tarde → mañana: "5 ene → 6 ene" es la noche que empieza el 5.', False),
    ('No borres ni muevas la columna A (oculta): es el identificador para reimportar tus respuestas.', False),
]
for i, (text, bold) in enumerate(lines, 1):
    c = ws.cell(row=i, column=1, value=text); c.font = Font(bold=bold, size=13 if i == 1 else 11); c.alignment = Alignment(wrap_text=True)
ws.column_dimensions['A'].width = 120

# --- Nights -------------------------------------------------------------------
cols = [('ID', 8), ('Noche', 20), ('Inferencia: dónde dormiste', 38), ('Tipo inferido', 20), ('Confianza', 11),
        ('Por qué', 46), ('Evidencia', 70), ('En el sitio', 18), ('✓ Sí', 7), ('✗ No', 7), ('Qué pasó (si es No)', 44)]
rows = []
for r in sorted(inf, key=lambda r: r['date'], reverse=True):
    if skip('night:' + r['date'], 'Noches'): continue
    rows.append(['night:' + r['date'], '%s → %s' % (fecha(r['evening']), fecha(r['date'])), r['inferredPlace'],
                 CAT.get(r['inferredCategory'], r['inferredCategory']), CONF[r['confidence']], r['rationale'],
                 '\n'.join(r['evidence']), 'Sí, tentativo' if r['confidence'] == 'high' else 'No, pendiente', None, None, None])
    REVIEW.append({'id': 'night:' + r['date'], 'sheet': 'nights', 'date': r['date'], 'evening': r['evening'], 'place': r.get('placeEn') or r['inferredPlace'],
                   'category': r['inferredCategory'], 'confidence': r['confidence'], 'why': r.get('rationaleEn') or r['rationale'], 'evidence': r['evidence'], 'counted': r['confidence'] == 'high'})
sheet('Noches', cols, rows, TICK, TICKV, 'Confianza')

# --- Trips --------------------------------------------------------------------
cols = [('ID', 8), ('Salida', 13), ('Regreso', 13), ('Noches', 8), ('Lugares según GPS', 34), ('Países', 20),
        ('Nombre sugerido', 40), ('Motivo (según tus registros)', 40), ('Para quién (sugerido)', 16), ('Confianza', 11), ('Fuente', 50),
        ('✓ Sí', 7), ('✗ No', 7), ('Qué pasó (si es No)', 44)]
rows = []
for t in sorted(trips, key=lambda t: t['leave'], reverse=True):
    if skip(t['id'], 'Viajes'): continue
    extra = []
    if t['inferredNights']:
        extra.append('%d noche(s) inferida(s)' % t['inferredNights'])
    if t['unknownNights']:
        extra.append('%d sin dato' % t['unknownNights'])
    rows.append([t['id'], fecha(t['leave']), fecha(t['back']), t['nights'], ', '.join(t['areas']),
                 ', '.join(t.get('countriesEs') or t['countries']), t['suggestedName'] + ((' (' + '; '.join(extra) + ')') if extra else ''),
                 t.get('purpose') or '—', t['suggestedOrg'] or '—', CONF[t['matchConfidence']], '\n'.join(t['matchedSources']) or 'Solo GPS',
                 None, None, None])
    REVIEW.append({'id': t['id'], 'sheet': 'trips', 'leave': t['leave'], 'back': t['back'], 'nights': t['nights'], 'areas': t['areas'], 'countries': t['countries'],
                   'name': t['suggestedName'], 'purpose': t.get('purpose') or '', 'org': t['suggestedOrg'] or '', 'confidence': t['matchConfidence'],
                   'sources': t['matchedSources'], 'inferred': t['inferredNights'], 'unknown': t['unknownNights']})
sheet('Viajes', cols, rows, TICK, TICKV, 'Confianza')

# --- Trip vs GPS conflicts ---------------------------------------------------
cols = [('ID', 8), ('Viaje documentado', 44), ('Fechas documentadas', 24), ('Fuente', 46),
        ('Noches con GPS en casa', 34), ('Lectura (✓ = el GPS tiene razón)', 46), ('✓ Sí', 7), ('✗ No', 7), ('Qué pasó (si es No)', 44)]
rows = []
for c in sorted(conflicts, key=lambda c: c['trip']['start'], reverse=True):
    t, b = c['trip'], c['baseNights']
    if len(b) < 2 and len(b) != c['nights']:
        continue  # one edge night = departure-day convention, not worth a question
    whole = len(b) == c['nights']
    if skip('conflict:%s:%s' % (t['start'], t['end']), 'Viajes vs GPS'): continue
    first_or_last = all(x in (str(date.fromordinal(date.fromisoformat(t['start']).toordinal() + 1)), t['end']) for x in b)
    reading = ('El GPS dice que no viajaste: quizás fue virtual o se canceló.' if whole else
               'Solo la primera o la última noche: probablemente saliste a la mañana o volviste la noche anterior.' if first_or_last else
               'Varias noches en casa en medio del viaje: quizás %s entre tramos.' % LBL['returnEs'])
    rows.append(['conflict:%s:%s' % (t['start'], t['end']), '%s [%s]' % (t.get('place', ''), t.get('org', '')),
                 '%s → %s' % (fecha(t['start']), fecha(t['end'])), t.get('source', ''),
                 ', '.join(fecha(x) for x in b) + ' (%d de %d)' % (len(b), c['nights']), reading, None, None, None])
    REVIEW.append({'id': 'conflict:%s:%s' % (t['start'], t['end']), 'sheet': 'conflicts', 'place': t.get('place', ''), 'org': t.get('org', ''), 'start': t['start'], 'end': t['end'],
                   'source': t.get('source', ''), 'homeNights': b, 'nights': c['nights'], 'whole': whole,
                   'reading': ('GPS says you did not travel: perhaps it was virtual or cancelled.' if whole else
                               'Only the first or last night: you probably left in the morning or came back the night before.' if first_or_last else
                               'Several nights at home mid-trip: perhaps you %s between legs.' % LBL['returnEn'])})
sheet('Viajes vs GPS', cols, rows, TICK, TICKV)

# --- To confirm (uncertain rows from documentedTrips.toConfirm) ------------
import math
def _js(p):
    t = p.read_text(); return json.loads(t[t.index('{'):].strip().rstrip(';'))
_visits = [v for v in _js(assets / 'detail.js')['visits'] if str(v['hierarchyLevel']) == '0']
_geo = _js(assets / 'geography.js')
def _km(a, b):
    p1, q1 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((q1 - p1) / 2) ** 2 + math.cos(p1) * math.cos(q1) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 6371.0088 * 2 * math.asin(min(1, math.sqrt(h)))
def gps_reading(d0, d1, target):
    vs = [v for v in _visits if v['start'][:10] <= d1 and v['end'][:10] >= d0]
    if not vs:
        return 'Sin registros de Google en esas fechas.'
    near = [v for v in vs if _km([v['lat'], v['lon']], target) <= 60]
    places = []
    for v in vs:
        g = _geo.get(str(v['cityId']), {})
        name = g.get('cityName', '?')
        if name not in places:
            places.append(name)
    return ('Sí: el GPS te ubica ahí (%d registros). ' % len(near) if near else 'No: el GPS no te ubica ahí. ') + 'Lugares registrados: ' + ', '.join(places[:6])
# Possible trips to check against GPS (config "review.possibleTrips"): row key -> [from, to, [lat, lon], label].
# The key is the CSV's destination_city, plus "|purpose" when one city has several rows (keyed by "review.keyByPurpose").
CHECKS = {k: tuple(v) for k, v in RV.get('possibleTrips', {}).items()}
tc = json.loads((work / 'trips-to-confirm.json').read_text())
cols = [('ID', 8), ('Viaje posible', 30), ('Fechas a revisar', 16), ('Motivo', 34), ('Qué encontró la búsqueda', 60),
        ('Qué dice el GPS', 50), ('Sugerencia', 16), ('✓ Sí', 7), ('✗ No', 7), ('Qué pasó (si es No)', 44)]
rows = []
for r in tc['pending']:
    key = r['destination_city'] + ('|' + r['purpose'] if r['destination_city'] in RV.get('keyByPurpose', []) else '')
    c = CHECKS.get(key)
    if skip('confirm:' + key, 'Por confirmar'): continue
    rows.append(['confirm:' + key, '%s, %s' % (r['destination_city'], r['destination_country']), c[3] if c else 'sin fecha',
                 r['purpose'], (r['notes'] + ' Evidencia: ' + r['evidence'])[:900],
                 gps_reading(c[0], c[1], c[2]) if c else '—', ('Viajé' if c and gps_reading(c[0], c[1], c[2]).startswith('Sí') else 'No viajé' if c else 'Viajé (sin fecha)'), None, None, None])
    g = gps_reading(c[0], c[1], c[2]) if c else ''
    seen = g.split('Lugares registrados: ')[1] if 'Lugares registrados: ' in g else ''
    REVIEW.append({'id': 'confirm:' + key, 'sheet': 'confirm', 'city': r['destination_city'], 'country': r['destination_country'], 'from': c[0] if c else '', 'to': c[1] if c else '',
                   'purpose': r['purpose'], 'found': (r['notes'] + ' Evidence: ' + r['evidence'])[:900],
                   'gps': (('Yes: GPS places you there.' if g.startswith('Sí') else 'No: GPS does not place you there.' if g.startswith('No:') else 'No Google records on those dates.') + (' Places recorded: ' + seen if seen else '')) if c else '',
                   'suggestion': 'I travelled' if c and g.startswith('Sí') else 'I did not travel' if c else 'I travelled (no date)'})
for r in tc['undated']:
    if skip('confirm-undated:' + r['destination_city'], 'Por confirmar'): continue
    rows.append(['confirm-undated:' + r['destination_city'], '%s, %s' % (r['destination_city'], r['destination_country']), 'sin fecha exacta',
                 r['purpose'], (r['notes'] + ' Evidencia: ' + r['evidence'])[:900], 'Sin fecha exacta para cruzar con el GPS.', 'Viajé (sin fecha)', None, None, None])
    REVIEW.append({'id': 'confirm-undated:' + r['destination_city'], 'sheet': 'confirm', 'city': r['destination_city'], 'country': r['destination_country'], 'from': '', 'to': '',
                   'purpose': r['purpose'], 'found': (r['notes'] + ' Evidence: ' + r['evidence'])[:900], 'gps': 'No exact date to check against GPS.', 'suggestion': 'I travelled (no date)'})
sheet('Por confirmar', cols, rows, TICK, TICKV)

# --- Movements -----------------------------------------------------------------
reviews = state['reviews']
def sev(m): return [f['code'] for f in m['flags'] if f['severity'] in ('warning', 'error')]
need = [m for m in moves if sev(m) and m['id'] not in reviews and not m.get('supersededBy') and not m.get('reconstructed')]
minor = {'distance_below_endpoint_displacement', 'zero_distance_with_displacement'}
groups = [
    ('auto-flight', 'Tramos marcados como auto o caminata que solo pueden ser vuelos (distancia y velocidad imposibles por tierra)', 'Contarlos como vuelo (ya aplicado de forma provisoria)', lambda m: m['id'] in autos),
    ('possible-flight', 'Posibles vuelos con apoyo del recorrido GPS', 'Contarlos como vuelo', lambda m: m.get('suggestedMode') == 'flying' or 'possible_air_travel_insufficient_path_support' in [f['code'] for f in m['flags']]),
    ('corrupt-distance', 'Distancias absurdas de Google (miles de km en minutos)', 'Excluirlos de los totales', lambda m: {'source_distance_exceeds_endpoint_scale', 'impossible_source_speed', 'impossible_endpoint_speed'} & set(sev(m))),
    ('over-24h', 'Movimientos de más de 24 h (Google juntó huecos o varios trayectos)', 'Excluirlos de los totales', lambda m: 'duration_over_24_hours' in sev(m)),
    ('flight-fragment', 'Fragmentos de vuelo de menos de 50 km', 'Excluirlos (el vuelo real ya está en otro tramo)', lambda m: {'flying_source_distance_below_50km', 'flying_source_speed_below_100kmh'} & set(sev(m))),
    ('too-fast-walk', 'Caminatas demasiado rápidas para ser a pie', 'Contarlas como auto', lambda m: m['mode'] == 'walking' and {'source_speed_above_mode_screen', 'endpoint_speed_above_mode_screen'} & set(sev(m))),
    ('too-fast-other', 'Autos o bicis más rápidos que el límite razonable, en distancias cortas', 'Mantener el modo y usar la distancia en línea recta', lambda m: {'source_speed_above_mode_screen', 'endpoint_speed_above_mode_screen'} & set(sev(m))),
    ('minor', 'Tramos cortos con la distancia de Google incompleta o en cero', 'Incluirlos en los totales usando la distancia en línea recta', lambda m: set(sev(m)) <= minor),
]
GROUP_EN = {
    'auto-flight': ('Segments marked as car or walking that can only be flights (distance and speed impossible on the ground)', 'Count them as flights (already applied provisionally)'),
    'possible-flight': ('Possible flights supported by the GPS path', 'Count them as flights'),
    'corrupt-distance': ('Absurd Google distances (thousands of km in minutes)', 'Leave them out of the totals'),
    'over-24h': ('Movements longer than 24 hours (Google joined gaps or several legs)', 'Leave them out of the totals'),
    'flight-fragment': ('Flight fragments under 50 km', 'Leave them out (the real flight is another segment)'),
    'too-fast-walk': ('Walks too fast to be on foot', 'Count them as car trips'),
    'too-fast-other': ('Cars or bikes faster than a reasonable limit, over short distances', 'Keep the mode and use the straight-line distance'),
    'minor': ("Short segments with Google's distance incomplete or zero", 'Include them using the straight-line distance'),
}
assigned = {g[0]: [] for g in groups}
for m in need + [m for m in moves if m['id'] in autos and m not in need]:
    for gid, *_rest, test in groups:
        if test(m):
            assigned[gid].append(m); break
cols = [('ID', 8), ('Grupo', 46), ('Cantidad', 10), ('Período', 22), ('Ejemplos', 60), ('Propuesta', 40),
        ('✓ Sí', 7), ('✗ No', 7), ('Qué pasó (si es No)', 44)]
rows = []
for gid, title, proposal, _ in groups:
    ms = sorted(assigned[gid], key=lambda m: m['startMs'])
    if not ms or skip('group:' + gid, 'Movimientos'):
        continue
    ex = ['%s · %s · %s km en línea recta' % (fecha(m['start']), MODE.get(m['mode'], m['mode']), round((m['endpointMeters'] or 0) / 1000)) for m in ms[:4]]
    rows.append(['group:' + gid, title, len(ms), '%s → %s' % (fecha(ms[0]['start']), fecha(ms[-1]['start'])),
                 '\n'.join(ex) + ('\n…' if len(ms) > 4 else ''), proposal, None, None, None])
    REVIEW.append({'id': 'group:' + gid, 'sheet': 'groups', 'group': gid, 'title': GROUP_EN[gid][0], 'proposal': GROUP_EN[gid][1], 'count': len(ms),
                   'from': ms[0]['start'][:10], 'to': ms[-1]['start'][:10],
                   'examples': ['%s · %s · %d km straight line' % (m['start'][:10], m['mode'], round((m['endpointMeters'] or 0) / 1000)) for m in ms[:4]],
                   'members': [{'id': m['id'], 'mode': m['mode'], 'endpointMeters': m['endpointMeters']} for m in ms]})
sheet('Movimientos', cols, rows, TICK, TICKV)

cols = [('ID', 8), ('Grupo', 20), ('Inicio', 18), ('Fin', 18), ('Modo según Google', 16), ('Distancia Google (km)', 14),
        ('Línea recta (km)', 14), ('Velocidad (km/h)', 12), ('Problema', 70), ('Respuesta propia (opcional)', 22)]
rows = []
for gid, *_ in groups:
    if gid == 'minor':
        continue
    for m in sorted(assigned[gid], key=lambda m: m['startMs']):
        rows.append([m['id'], gid, m['start'][:16].replace('T', ' '), m['end'][:16].replace('T', ' '), MODE.get(m['mode'], m['mode']),
                     round((m['distanceMeters'] or 0) / 1000, 1), round((m['endpointMeters'] or 0) / 1000, 1),
                     round(m['endpointSpeedKmh'] or 0), '\n'.join(f['reason'] for f in m['flags'] if f['severity'] != 'info')[:600], None])
sheet('Detalle movimientos', cols, rows, {'Respuesta propia (opcional)'},
      {'Respuesta propia (opcional)': ['Vuelo', 'Auto', 'Caminando', 'Excluir', 'Dejar como está']})

if SKIPPED:
    cu = wb['Cómo usar']; r0 = cu.max_row + 2
    cu.cell(row=r0, column=1, value='Ya respondido (no aparece de nuevo): ' + ', '.join('%s %d' % kv for kv in SKIPPED.items()) + '. Tus respuestas quedan guardadas en review-answers.json.').font = Font(bold=True, size=11)
wb.move_sheet('Cómo usar', offset=-wb.index(wb['Cómo usar']))
wb.save(out)
(work / 'review-items.json').write_text(json.dumps({'built': str(date.today()), 'workbook': out.name, 'items': REVIEW}, ensure_ascii=False, separators=(',', ':')))
print('saved', out, {s.title: s.max_row - 1 for s in wb.worksheets})
print('groups', {k: len(v) for k, v in assigned.items()})
print('already answered, left out', SKIPPED)
