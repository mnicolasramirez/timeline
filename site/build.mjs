// Static, read-only site build. Map first; Trips, Statistics, Journal, Review, About and Export as separate pages.
// Pages are static HTML; interactive views read compact JSON from /data.
// Usage: TRIPS_CONFIG=<config.json> [TRIPS_OUT=<dir>] node site/build.mjs <workdir> <assets> [answers.json]
// Output goes to TRIPS_OUT (default site/public). Everything personal comes from the config file.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [work, assets, answersPath] = process.argv.slice(2);
const out = path.resolve(process.env.TRIPS_OUT || path.join(here, 'public'));
const J = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const CFG_PATH = path.resolve(process.env.TRIPS_CONFIG || 'trips.config.json');
const CFG = J(CFG_PATH);
const SITE = CFG.site || {};
const fromCfg = p => path.resolve(path.dirname(CFG_PATH), p);
const ORGS = (CFG.orgs || []).map(o => (typeof o === 'string' ? { name: o } : o));
const CORR_KEY = (CFG.formats || {}).correctionKey || 'tripsCorrection';
const W = (p, name) => { const c = { window: {} }; vm.runInNewContext(fs.readFileSync(p, 'utf8'), c); return c.window[name]; };
const FS = W(path.join(here, 'src/flightstats.js'), 'FlightStats'); // flight times, shared with the Statistics page

const history = W(path.join(assets, 'history.js'), 'TIMELINE_HISTORY');
const detail = W(path.join(assets, 'detail.js'), 'TIMELINE_DETAIL');
const geo = W(path.join(assets, 'geography.js'), 'TIMELINE_GEOGRAPHY');
// Hand-confirmed trip reconstructions (optional file).
const reconPath = path.join(assets, 'reconstruction.js');
const recon = fs.existsSync(reconPath) ? W(reconPath, 'TIMELINE_RECONSTRUCTION') : {};
const movements = J(path.join(assets, 'movements.json')).records;
const nightsData = J(path.join(work, 'nights.json'));
const detected = J(path.join(work, 'trips-detected.json'));
const inferences = J(path.join(work, 'night-inferences.json'));
const state = J(path.join(work, 'state-rev6.json'));
const combined = J(path.join(work, 'known-trips-combined.json'));
const metro = J(path.join(work, 'metro-names.json'));
const answers = answersPath && fs.existsSync(answersPath) ? J(answersPath) : { trips: {} };
const exportDir = path.join(work, 'export');
// Named places: placeID -> {name, category, confidence, ...} from pipeline/places-merge.py. Optional.
const resolvedPath = path.join(work, 'places-resolved.json');
const resolved = fs.existsSync(resolvedPath) ? J(resolvedPath) : {};
// Flight register from your booking emails (pipeline/import-flights.py). Optional.
const registerPath = path.join(work, 'flight-register.json');
const REG = fs.existsSync(registerPath) ? J(registerPath) : null;

// ---------- helpers ----------
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const D = s => new Date(s.slice(0, 10) + 'T12:00:00Z');
const fmt = s => { const d = D(s); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };
function range(a, b) {
  const x = D(a), y = D(b);
  if (x.getUTCFullYear() !== y.getUTCFullYear()) return `${fmt(a)} – ${fmt(b)}`;
  if (x.getUTCMonth() !== y.getUTCMonth()) return `${MON[x.getUTCMonth()]} ${x.getUTCDate()} – ${MON[y.getUTCMonth()]} ${y.getUTCDate()}, ${y.getUTCFullYear()}`;
  if (x.getUTCDate() === y.getUTCDate()) return fmt(a);
  return `${MON[x.getUTCMonth()]} ${x.getUTCDate()}–${y.getUTCDate()}, ${y.getUTCFullYear()}`;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = x => Math.round(x).toLocaleString('en-US');
const km = (a, b) => { const r = x => x * Math.PI / 180, p = r(a[0]), q = r(b[0]); const h = Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(r(b[1] - a[1]) / 2) ** 2; return 6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(h))); };
const today = new Date().toISOString().slice(0, 10);
const dataEnd = history.dateRange.displayEnd.slice(0, 10);
// Home eras (nights.json, from the config's "homes"): the era a date falls in, and an era's index.
const eras = nightsData.eras;
const eraOn = day => eras.reduce((cur, e) => (day >= e.start ? e : cur), eras[0]);
const eraIdx = base => Math.max(0, eras.findIndex(e => e.base === base));
const GAP = (CFG.dataGaps || [])[0] || null; // the first gap is shown in Statistics
const REVIEW_FROM = CFG.reviewFrom || (CFG.homes || []).slice(-1)[0]?.from || '';
// Optional built-in saved view (config "site.sinceView": {"name", "from"}), e.g. everything since a given date.
const SINCE = SITE.sinceView ? { id: 'since-' + SITE.sinceView.from.slice(0, 4), name: SITE.sinceView.name, from: SITE.sinceView.from } : null;
function gapsText() {
  const g = (CFG.dataGaps || []).map(x => `${esc(x.reason || 'No records')} (${longDate(x.from)} – ${longDate(x.to)}); those nights show as "no data".`);
  return (g.length ? g.join(' ') + ' ' : '') + 'Periods with sparse records leave many nights unknown.';
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = s => `${MONTHS[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}, ${s.slice(0, 4)}`;
function homeBasesText() {
  if (eras.length === 1) return `${esc(eras[0].base)} for the whole period.`;
  return eras.map((e, i) => i === 0 ? `${esc(e.base)} until ${longDate(e.end)}` : i === eras.length - 1 ? `${esc(e.base)} from ${longDate(e.start)}` : `${esc(e.base)} from ${longDate(e.start)} to ${longDate(e.end)}`).join('; ') + '.';
}

// ---------- places ----------
const placeIds = Object.keys(geo);
const placeIdx = Object.fromEntries(placeIds.map((id, i) => [id, i]));
const places = placeIds.map(id => { const g = geo[id], m = metro[id] || {}; return [g.cityName, m.metro || g.cityName, g.regionName || '', g.countryCode, g.countryName, +g.lat.toFixed(4), +g.lon.toFixed(4)]; });
const metroOf = id => (metro[id] || {}).metro || (geo[id] || {}).cityName || '';
const nearestPlace = (lat, lon) => { let best = null, bd = 1e9; for (const id of placeIds) { const g = geo[id], d = km([lat, lon], [g.lat, g.lon]); if (d < bd) { bd = d; best = id; } } return bd < 120 ? best : null; };

// ---------- visits ----------
const top = detail.visits.filter(v => String(v.hierarchyLevel) === '0').sort((a, b) => a.startMs - b.startMs);
const visitById = Object.fromEntries(top.map(v => [v.id, v]));
// Named places: compact table [name, category, confidence h|m|l]; visits carry its index as a 7th field.
const named = [], namedIdx = {};
for (const [pid, r] of Object.entries(resolved)) {
  if (!r.name || !['high', 'medium', 'low'].includes(r.confidence)) continue;
  namedIdx[pid] = named.length; named.push([r.name, r.category, r.confidence[0]]);
}
// Home stays "Home", not the building's Google name.
for (const v of top) if (v.semanticType === 'Home' && namedIdx[v.placeID] != null) named[namedIdx[v.placeID]] = ['Home', 'home', 'h'];
// Per-visit corrections (visit-name-overrides.json): they win over Google and calendar names for that visit only.
const overridesPath = path.join(work, 'visit-name-overrides.json');
const overrides = fs.existsSync(overridesPath) ? (J(overridesPath).visits || {}) : {};
// Night names from the flight corrections ("nightNames": {morning date: name}): the visits of that night take the name.
for (const [d, name] of Object.entries(REG?.nightNames || {})) for (const id of nightsData.nights.find(n => n.date === d)?.sourceIds || []) overrides[id] = { name, category: 'lodging' };
// Per-place corrections: a Google place renamed for every visit to it.
for (const [pid, o] of Object.entries((fs.existsSync(overridesPath) ? J(overridesPath).places : null) || {})) { if (!o.name) continue; if (namedIdx[pid] != null) named[namedIdx[pid]] = [o.name, o.category || 'other', 'h']; else { namedIdx[pid] = named.length; named.push([o.name, o.category || 'other', 'h']); } }
const visitNamed = {};
for (const [id, o] of Object.entries(overrides)) { if (!visitById[id] || !o.name) continue; visitNamed[id] = named.length; named.push([o.name, o.category || 'other', 'h']); }
const nidOf = v => visitNamed[v.id] ?? namedIdx[v.placeID] ?? -1;
const nameOf = v => { const i = nidOf(v); return i < 0 ? null : named[i]; };
const visits = top.map(v => [v.startMs, v.endMs, +v.lat.toFixed(5), +v.lon.toFixed(5), placeIdx[String(v.cityId)] ?? -1, v.start.slice(19), nidOf(v)]);

// ---------- calendar stops ----------
// Calendar events with a physical place and no GPS stop around them (GPS gap): shown in the Journal and search
// as "From your calendar · planned". Events that overlap a GPS stop are left out: the GPS stop already shows the day,
// and many such events were not attended. Row: [startMs, endMs, utcOffset, name, title, category, placeIdx, lat, lon].
const calPath = path.join(work, 'calendar-travel-events.json');
const calendarStops = [];
if (fs.existsSync(calPath)) {
  const MEALRE = /\b(dinner|cena|lunch|almuerzo|breakfast|desayuno|brunch|restaurant|ristorante|restaurante|trattoria|steakhouse|grill|bistro|reservation at)\b/i;
  const firstMs = Date.parse(history.dateRange.displayStart);
  const seen = {};
  for (const e of J(calPath)) {
    if (e.all_day || !e.location || e.type === 'flight' || /^https?:|zoom|teams|meet\.google|webex/i.test(e.location)) continue;
    const a = Date.parse(e.start), b = Date.parse(e.end); if (!(a >= firstMs) || !(b > a)) continue;
    if (top.some(v => v.startMs <= b + 45 * 60e3 && v.endMs >= a - 45 * 60e3 && v.endMs - v.startMs >= 10 * 60e3)) continue;
    // where you were: the GPS stop nearest in time (within a day) gives the city and the local clock
    let near = null, nd = 864e5;
    for (const v of top) { const d = Math.min(Math.abs(v.startMs - a), Math.abs(v.endMs - a)); if (d < nd) { nd = d; near = v; } }
    const name = e.location.split(',')[0].trim().slice(0, 80);
    const key = e.start.slice(0, 10) + '|' + name.toLowerCase();
    const row = [a, b, near ? near.start.slice(19) : e.start.slice(19), name, e.title || '', MEALRE.test(e.title + ' ' + e.location) ? 'restaurant' : 'meeting', near ? placeIdx[String(near.cityId)] ?? -1 : -1, near ? +near.lat.toFixed(5) : 0, near ? +near.lon.toFixed(5) : 0];
    if (seen[key]) { const r = seen[key]; r[0] = Math.min(r[0], a); r[1] = Math.max(r[1], b); if (/^reservation/i.test(r[4]) && !/^reservation/i.test(row[4])) { r[4] = row[4]; r[3] = row[3]; } continue; }
    seen[key] = row; calendarStops.push(row);
  }
  calendarStops.sort((x, y) => x[0] - y[0]);
}

// ---------- nights ----------
const CAT = { foreign: 'F', domestic: 'D', base: 'B', unknown: 'U', transit: 'T', transit_away: 'A', nodata: 'N' };
// High-confidence inferences count now, tentatively, until they are confirmed in the review.
const tentative = Object.fromEntries(inferences.filter(r => r.confidence === 'high').map(r => [r.date, r]));
const nights = nightsData.nights.map(n => {
  const v = (n.sourceIds || []).map(id => visitById[id]).find(Boolean);
  const t = ['unknown', 'transit'].includes(n.category) && tentative[n.date];
  if (t) {
    const pid = t.refLat != null ? nearestPlace(t.refLat, t.refLon) : null;
    return [n.date, CAT[t.inferredCategory] || 'U', pid ? placeIdx[pid] : -1, eraIdx(n.base), 0, 1];
  }
  return [n.date, CAT[n.category] || 'U', v ? (placeIdx[String(v.cityId)] ?? -1) : -1, eraIdx(n.base), n.confirmed ? 1 : 0, 0];
});

// ---------- movements: flights + distance by mode ----------
const reviews = state.reviews || {};
const autos = new Set(nightsData.autoFlights);
const flights = [], modes = {};
const MODE = { flying: 'air', 'in passenger vehicle': 'car', walking: 'walk', cycling: 'bike', running: 'walk', 'in bus': 'transit', 'in subway': 'transit', 'in train': 'transit', 'in tram': 'transit', 'in ferry': 'transit', motorcycling: 'car' };
for (const m of movements) {
  if (m.supersededBy) continue;
  const rv = reviews[m.id], isAuto = autos.has(m.id);
  const mode = rv?.mode || (isAuto ? 'flying' : m.mode);
  const needs = m.flags.some(f => ['warning', 'error'].includes(f.severity));
  const excluded = rv ? rv.exclude : (isAuto ? false : needs);
  if (excluded) continue;
  const dist = (rv?.distanceMeters ?? (isAuto ? m.endpointMeters : m.distanceMeters)) || 0;
  const day = m.start.slice(0, 10), k = MODE[mode];
  if (k) { modes[day] ??= {}; modes[day][k] = +((modes[day][k] || 0) + dist / 1000).toFixed(2); }
  if (mode === 'flying' && m.from && m.to) {
    const a = nearestPlace(m.from.lat, m.from.lon), b = nearestPlace(m.to.lat, m.to.lon);
    flights.push([m.start, m.end, +((dist || m.endpointMeters) / 1000).toFixed(1), a ? metroOf(a) : '?', b ? metroOf(b) : '?', a ? geo[a].countryCode : '', b ? geo[b].countryCode : '', isAuto ? 1 : 0, m.flight || '', [+m.from.lat.toFixed(3), +m.from.lon.toFixed(3), +m.to.lat.toFixed(3), +m.to.lon.toFixed(3)]]);
  }
}
flights.sort((a, b) => a[0].localeCompare(b[0]));
// GPS flights you ruled out (flight corrections "dropGps": [{start: "YYYY-MM-DDTHH:MM"}]): off the site, kept in the raw data.
for (const x of REG?.dropGps || []) { const i = flights.findIndex(f => f[0].startsWith(x.start)); if (i >= 0) flights.splice(i, 1); else console.log('dropGps: no GPS flight starts at ' + x.start); }
// Airport codes: documented flights carry IATA codes and flight numbers
// ("XX 123 2026-01-15 AAA-BBB"); GPS flights map each endpoint to the nearest airport in the config's airports file.
// f[10], f[11] = from/to code ('' when no airport within 60 km).
const AIR = CFG.airports ? J(fromCfg(CFG.airports)) : {}; delete AIR._note;
const airportNear = (lat, lon) => { let best = '', bd = 60; for (const [c, a] of Object.entries(AIR)) { const d = km([lat, lon], [a[0], a[1]]); if (d < bd) { bd = d; best = c; } } return best; };
const docFlights = [];
for (const k of combined) for (const m of String(k.flights || '').matchAll(/\b([A-Z0-9]{2}) ?(\d{1,4})\s+(\d{4}-\d\d-\d\d)\s+([A-Z]{3})-([A-Z]{3})\b/g)) docFlights.push({ no: m[1] + ' ' + m[2], date: m[3], from: m[4], to: m[5] });
const unmatchedAirports = new Set();
for (const f of flights) {
  let a = airportNear(f[9][0], f[9][1]), b = airportNear(f[9][2], f[9][3]);
  const day = f[0].slice(0, 10), near = d => Math.abs(D(d) - D(day)) <= 86400e3;
  const doc = docFlights.find(x => near(x.date) && (x.from === a || x.to === b) && (x.date === day || (x.from === a && x.to === b)));
  if (doc) { a = doc.from; b = doc.to; if (!f[8]) f[8] = doc.no; doc.used = 1; }
  if (!a) unmatchedAirports.add(f[3]); if (!b) unmatchedAirports.add(f[4]);
  f.push(a, b, 0);
}
// ---------- flight register (your booking emails, pipeline/import-flights.py) ----------
// Each GPS flight is matched to one register row: departure date within one day, both GPS endpoints within 75 km of
// the row's airports, the closest scheduled departure first. The row's airports and flight number win (another number
// already on the flight becomes an alias). f[12] carries what the register adds, or 0:
//   b  scheduled block time in minutes (gate to gate): the main duration when known
//   sd scheduled departure, local "HH:MM"; dl minutes late (GPS start minus scheduled departure) when 60 or more
//   gl 1 when the GPS segment runs over an hour longer than the schedule (ground waits, a connection): GPS is marked
//   al codeshare or replaced numbers; air airline name for a flight with no number; n a note from your corrections
//   doc 1 for a flown row with no GPS flight, added as a documented flight timed by the schedule; nt 1 when untimed
// Rows with status "unknown" are used only when a GPS flight confirms them.
// A GPS segment that runs from the first leg's origin to a connecting leg's destination is two flights merged at the
// connection: the GPS flight becomes the first leg (its end moved to the connection airport, GPS marked) and the
// connecting leg is added as a documented flight. A flown row on a route that already has a flight within a day is a
// duplicate or a rebooking and is not added; those rows are listed in the build log.
const REG_KM = 75, REG_KM_LOOSE = 400, DELAY_MIN = 60, LONGER_MIN = 60, CONN_H = 8;
const normNo = s => { const m = /^([A-Z0-9]{2}) ?0*(\d{1,4})$/.exec(String(s || '').toUpperCase().trim()); return m ? m[1] + ' ' + m[2] : String(s || ''); };
const regRows = (REG?.rows || []).filter(r => AIR[r.from] && AIR[r.to]);
const regStats = { gps: flights.length, matched: 0, numbered: 0, aliased: 0, recoded: [], split: [], documented: [], duplicates: [], unmatchedUnknown: 0 };
if (regRows.length) {
  const fStart = f => [f[9][0], f[9][1]], fEnd = f => [f[9][2], f[9][3]];
  const minsApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 60e3;
  const cand = [];
  flights.forEach((f, i) => {
    const day = f[0].slice(0, 10);
    regRows.forEach((r, j) => {
      const dd = Math.abs(D(r.date) - D(day)) / 86400e3; if (dd > 1) return;
      const da = km(fStart(f), AIR[r.from]), db = km(fEnd(f), AIR[r.to]);
      const dt = r.dep ? minsApart(f[0], r.dep) : dd * 1440 + 720;
      if (da <= REG_KM && db <= REG_KM) cand.push([dt, i, j]);
      // GPS that starts or ends late (one end up to 400 km off): flown rows only, with a scheduled departure within
      // 2 hours, and after every match with both ends in place.
      else if (r.status === 'flown' && Math.min(da, db) <= REG_KM && Math.max(da, db) <= REG_KM_LOOSE && r.dep && dt <= 120) cand.push([dt + 1e6, i, j]);
    });
  });
  cand.sort((a, b) => a[0] - b[0]);
  const usedF = new Set(), usedR = new Set();
  const setEnd = (f, k, code) => { // k 0 = departure, 1 = arrival; moves a GPS endpoint far from the row's airport to it
    const a = AIR[code];
    if (f[10 + k] !== code) { if (f[10 + k]) regStats.recoded.push(f[0].slice(0, 10) + ' ' + f[10 + k] + '→' + code); f[10 + k] = code; }
    if (km([f[9][2 * k], f[9][2 * k + 1]], a) > 30) { f[3 + k] = a[2]; f[5 + k] = a[3]; f[9][2 * k] = a[0]; f[9][2 * k + 1] = a[1]; f[2] = +km(fStart(f), fEnd(f)).toFixed(1); }
  };
  const merge = (i, j, toCode) => {
    usedF.add(i); usedR.add(j);
    const f = flights[i], r = regRows[j], x = {};
    regStats.matched++;
    if (r.no) { if (f[8] && normNo(f[8]) !== r.no) x.al = [f[8]]; if (!f[8]) regStats.numbered++; f[8] = r.no; } else if (r.airline) x.air = r.airline;
    if (r.aliases) x.al = [...new Set([...(x.al || []), ...r.aliases])];
    if (x.al) regStats.aliased++;
    setEnd(f, 0, r.from); setEnd(f, 1, toCode || r.to);
    if (r.block) { x.b = r.block; if (minsApart(f[1], f[0]) - r.block > LONGER_MIN) x.gl = 1; }
    if (r.dep) { x.sd = r.depLocal; const late = Math.round((Date.parse(f[0]) - Date.parse(r.dep)) / 60e3); if (late >= DELAY_MIN) x.dl = late; }
    if (r.note) x.n = r.note;
    f[12] = Object.keys(x).length ? x : 0;
  };
  for (const [, i, j] of cand) if (!usedF.has(i) && !usedR.has(j)) merge(i, j);
  // Two legs merged at a connection.
  const docRow = (r, extra) => {
    const A = AIR[r.from], B = AIR[r.to], x = Object.assign({ doc: 1 }, extra);
    if (r.no) { if (r.aliases) x.al = r.aliases; } else if (r.airline) x.air = r.airline;
    if (r.block) x.b = r.block;
    if (r.dep) x.sd = r.depLocal; else x.nt = 1;
    if (r.note) x.n = r.note;
    const start = r.dep || r.noon, f = [start, r.arr || r.arrEst, r.km, A[2], B[2], A[3], B[3], 0, r.no, [A[0], A[1], B[0], B[1]], r.from, r.to, x];
    const day = start.slice(0, 10); modes[day] ??= {}; modes[day].air = +((modes[day].air || 0) + r.km).toFixed(2);
    return f;
  };
  const added = [];
  flights.forEach((f, i) => {
    if (usedF.has(i)) return;
    const day = f[0].slice(0, 10);
    for (const [j, r1] of regRows.entries()) {
      if (usedR.has(j) || Math.abs(D(r1.date) - D(day)) > 86400e3 || km(fStart(f), AIR[r1.from]) > REG_KM || !r1.dep) continue;
      const k = regRows.findIndex((r2, k) => !usedR.has(k) && k !== j && r2.from === r1.to && r2.dep && Date.parse(r2.dep) > Date.parse(r1.dep) && Date.parse(r2.dep) - Date.parse(r1.arr || r1.arrEst) < CONN_H * 3600e3 && km(fEnd(f), AIR[r2.to]) <= REG_KM);
      if (k < 0) continue;
      merge(i, j, r1.to); flights[i][12] = Object.assign(flights[i][12] || {}, { gl: 1 });
      usedR.add(k);
      // The connecting leg keeps its schedule only if it leaves after the first leg could have landed (GPS start plus
      // the first leg's block time); otherwise (a delay or a rebooking) it is placed at the GPS arrival, untimed.
      const r2 = regRows[k], leg = docRow(r2, { cx: 1 });
      if (Date.parse(r2.dep) < Date.parse(f[0]) + ((r1.block || 60 * FS.typical([0, 0, r1.km])) - 15) * 60e3) {
        leg[0] = leg[1] = f[1]; delete leg[12].sd; leg[12].nt = 1;
        leg[12].n = 'The scheduled time does not fit the GPS times (a delay or a rebooking)';
      }
      added.push(leg);
      regStats.split.push(day + ' ' + r1.from + '-' + r1.to + '-' + regRows[k].to);
      break;
    }
  });
  regStats.unmatchedGps = flights.filter((f, i) => !usedF.has(i));
  regRows.forEach((r, j) => {
    if (usedR.has(j)) return;
    if (r.status !== 'flown') { regStats.unmatchedUnknown++; return; }
    const dup = [...flights, ...added].find(f => Math.abs(D(f[0].slice(0, 10)) - D(r.date)) <= 86400e3 && km(fStart(f), AIR[r.from]) <= REG_KM && km(fEnd(f), AIR[r.to]) <= REG_KM);
    if (dup) { regStats.duplicates.push(r.date + ' ' + r.from + '-' + r.to + ' ' + (r.no || r.airline) + ' (flown ' + dup[0].slice(0, 16) + (dup[8] ? ' ' + dup[8] : '') + ')'); return; }
    added.push(docRow(r));
  });
  for (const f of added) { flights.push(f); regStats.documented.push(f); }
  flights.sort((a, b) => a[0].localeCompare(b[0]));
  console.log('Flight register: ' + regStats.matched + ' of ' + regStats.gps + ' GPS flights matched (' + regStats.numbered + ' numbers filled, ' + regStats.recoded.length + ' airport codes corrected, ' + regStats.aliased + ' with aliases, ' + regStats.split.length + ' split at a connection); ' + regStats.documented.length + ' documented flights added; ' + regStats.unmatchedUnknown + ' unconfirmed rows not used.');
  console.log('Airport codes corrected: ' + (regStats.recoded.join(', ') || 'none'));
  console.log('Split at a connection: ' + (regStats.split.join(', ') || 'none'));
  console.log('GPS flights with no register row: ' + (regStats.unmatchedGps.map(f => f[0].slice(0, 10) + ' ' + (f[10] || f[3]) + '-' + (f[11] || f[4])).join(', ') || 'none'));
  console.log('Documented flights added: ' + regStats.documented.map(f => f[0].slice(0, 10) + ' ' + f[10] + '-' + f[11] + (f[8] ? ' ' + f[8] : '')).join(', '));
  console.log('Flown rows not added (a flight on that route within a day): ' + (regStats.duplicates.join('; ') || 'none'));
}
const airportsOut = Object.fromEntries(Object.entries(AIR).map(([c, a]) => [c, [a[2], a[3], a[0], a[1]]]));

// ---------- trips ----------
// Short names: the 3 cities with most nights, in route order, plus "+N"; home city dropped.
function shortName(title, homeCity, nl) {
  if (!/ > /.test(title)) return '';
  const cities = [...new Set(title.split(/\s*>\s*/).map(x => x.trim()).filter(x => x && x !== homeCity))];
  if (cities.length <= 2) return cities.join(', ') === title ? '' : cities.join(', ');
  const nights = c => nl.filter(n => n.area === c || (c === 'New York' && n.area === 'New York City')).length;
  const keep = cities.map((c, i) => ({ c, i, n: nights(c) })).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, cities.length > 3 ? 2 : 3).sort((a, b) => a.i - b.i).map(x => x.c);
  return keep.join(', ') + (cities.length > keep.length ? ' +' + (cities.length - keep.length) : '');
}
// Airport route: AAA–BBB–CCC–AAA from the trip's flights (codes in f[10], f[11]).
// A stop is a connection (lower-case in the string) when the next flight leaves the same airport within 8 hours for another airport.
function routeOf(fl) {
  const out = [];
  fl.forEach((f, i) => {
    const a = f[10] || '?', b = f[11] || '?', nx = fl[i + 1];
    if (!out.length || out[out.length - 1].toUpperCase() !== a) out.push(a);
    const conn = nx && nx[10] === b && nx[11] !== a && Date.parse(nx[0]) - Date.parse(f[1]) < 8 * 3600e3; // a flight straight back is a visit, not a connection
    out.push(conn ? b.toLowerCase() : b);
  });
  return out.length >= 2 && !out.every(x => x === '?') ? out.join('–') : '';
}
const confirmedRecon = recon.trips || [];
// Automatic names (config tripNames.auto): "off" keeps the suggested name; "gps" uses the automatic name
// (pipeline/detect-trips.py autoName) for trips with no documented match; "unconfirmed" for every unconfirmed trip.
// A name the owner confirmed always wins. A date-range fallback is not used: the card already shows the dates.
const AUTO = (CFG.tripNames || {}).auto || 'off';
const autoTitle = t => !t.autoName || t.autoNameFrom === 'dates' || AUTO === 'off' ? t.suggestedName : AUTO === 'unconfirmed' || (AUTO === 'gps' && t.matchConfidence === 'low') ? t.autoName : t.suggestedName;
const nightsByDate = Object.fromEntries(nightsData.nights.map(n => [n.date, n]));
const infByDate = Object.fromEntries(inferences.map(r => [r.date, r]));
const ORG = o => (o || '').replace(/^Personal\/other$/, 'Personal');
const trips = detected.map(t => {
  const ans = answers.trips?.[t.id];
  if (ans && ans.status === 'not-a-trip') return null;
  const rc = confirmedRecon.find(c => c.start >= t.leave && c.start <= t.back);
  const title = ans?.name || (rc ? rc.title : autoTitle(t));
  const nl = t.nightDates.map(d => {
    const n = nightsByDate[d] || {}, i = infByDate[d], v = (n.sourceIds || []).map(id => visitById[id]).find(Boolean);
    const inferred = ['unknown', 'transit'].includes(n.category) && i;
    const nm = !inferred && v ? nameOf(v) : null;
    const stay = nm && nm[1] === 'lodging' && nm[2] !== 'l' ? nm[0] : '';
    return { date: d, category: inferred ? i.inferredCategory : n.category, area: inferred ? i.placeEn : (n.showArea && n.area ? n.area : v ? metroOf(String(v.cityId)) : (n.area || '')), stay, inferred: !!inferred, confidence: i?.confidence, tentative: !!(inferred && i.confidence === 'high') };
  });
  const fl = flights.filter(f => f[0].slice(0, 10) >= t.leave && f[0].slice(0, 10) <= t.back);
  const homeCity = eraOn(t.leave).base;
  return { id: t.id, slug: t.id, title, leave: t.leave, back: t.back, nights: t.nights, org: ORG(ans?.org || t.suggestedOrg), purpose: (ans && 'purpose' in ans ? ans.purpose : t.purpose) || '',
    status: ans?.status === 'confirmed' || rc ? 'confirmed' : 'proposed', countries: t.countries, areas: t.areas, km: +fl.reduce((a, f) => a + f[2], 0).toFixed(0), flights: fl.length,
    note: rc?.notes || ans?.notes || '', links: rc?.links || [], nightsList: nl, flightRows: fl, documented: t.documented || [],
    short: shortName(title, homeCity, nl), route: routeOf(fl) };
}).filter(Boolean);
// Documented trips with no GPS-detected match (mostly before Google had enough data).
for (const k of combined.filter(k => k.tier === 1 && k.status !== 'cancelled')) {
  if (trips.some(t => t.leave <= k.end && t.back >= k.start)) continue;
  const n = Math.max(0, Math.round((D(k.end) - D(k.start)) / 86400e3));
  trips.push({ id: 'doc-' + k.start, slug: 'doc-' + k.start, title: k.place, leave: k.start, back: k.end, nights: n, org: ORG(k.org), purpose: k.purpose !== 'unknown' ? k.purpose : '',
    status: 'documented', countries: String(k.country || '').split(' > '), areas: [], km: 0, flights: 0, note: '', links: [], nightsList: [], flightRows: [], documented: [k], historical: true });
}
// Documented flights from the register (f[12].doc) outside every trip: a run of them that leaves home and comes back
// within 21 days becomes a documented trip, its nights counted from the flight dates. A one-way run stays a flight only.
const cityHome = (f, k) => f[3 + k] === eraOn(f[0].slice(0, 10)).base;
const orphans = flights.filter(f => f[12]?.doc && !trips.some(t => f[0].slice(0, 10) >= t.leave && f[0].slice(0, 10) <= t.back));
const oneWay = [];
for (let i = 0; i < orphans.length;) {
  const g = [orphans[i++]];
  while (i < orphans.length && !cityHome(g[g.length - 1], 1) && D(orphans[i][0]) - D(g[g.length - 1][0]) <= 21 * 86400e3) g.push(orphans[i++]);
  if (!cityHome(g[0], 0) || !cityHome(g[g.length - 1], 1)) { oneWay.push(...g); continue; }
  const leave = g[0][0].slice(0, 10), back = g[g.length - 1][0].slice(0, 10), home = eraOn(leave).base;
  const cities = [...new Set(g.map(f => f[4]).filter(c => c !== home))], cn = Object.assign(Object.fromEntries(Object.values(geo).map(x => [x.countryCode, x.countryName])), CFG.countryNames || {});
  trips.push({ id: 'flights-' + leave, slug: 'flights-' + leave, title: cities.join(' > ') || g[0][4], leave, back, nights: Math.round((D(back) - D(leave)) / 86400e3), org: '', purpose: '',
    status: 'documented', countries: [...new Set(g.slice(0, -1).map(f => f[6]).filter(Boolean))].map(c => cn[c] || c), areas: [], km: 0, flights: 0, note: '', links: [], nightsList: [], flightRows: [], documented: [], historical: true, fromFlights: true });
}
if (oneWay.length) console.log('Documented flights with no trip (the other leg is not in your records): ' + oneWay.map(f => f[0].slice(0, 10) + ' ' + f[10] + '-' + f[11]).join(', '));
// Documented trips list the flights on their dates too.
for (const t of trips.filter(t => t.historical)) {
  t.flightRows = flights.filter(f => f[0].slice(0, 10) >= t.leave && f[0].slice(0, 10) <= t.back);
  t.flights = t.flightRows.length; t.km = +t.flightRows.reduce((a, f) => a + f[2], 0).toFixed(0); t.route = routeOf(t.flightRows);
}
// Nights from your records: a documented trip (no GPS for its dates) places its nights by its flights. The night after
// a day is in the city where that day's last flight landed (or the last flight before it), and in the air when that
// flight lands the next day. Only nights GPS has nothing for (no row, unknown, no data) are filled, so they show on the
// map, in Statistics and on the trip page; they are marked as from your records (n[5] = 2).
{
  const addDay = (d, k = 1) => new Date(D(d).getTime() + k * 864e5).toISOString().slice(0, 10);
  const byDate = Object.fromEntries(nights.map((n, i) => [n[0], i]));
  const cname = Object.fromEntries(Object.values(geo).map(x => [x.countryCode, x.countryName]));
  const homeCC = base => (CFG.homes || []).find(h => h.name === base)?.country || '';
  const placeOf = code => {
    const a = AIR[code]; let i = places.findIndex(p => p[1] === a[2] && p[3] === a[3]);
    if (i < 0) { i = places.length; places.push([a[2], a[2], '', a[3], (CFG.countryNames || {})[a[3]] || cname[a[3]] || a[3], a[0], a[1]]); }
    return i;
  };
  let filled = 0;
  for (const t of trips.filter(t => t.historical && t.flightRows.length && !t.nightsList.length)) {
    for (let d = addDay(t.leave); d <= t.back; d = addDay(d)) {
      const eve = addDay(d, -1), last = t.flightRows.filter(f => f[0].slice(0, 10) <= eve).pop();
      if (!last || !AIR[last[11]]) continue;
      const landed = last[12]?.nt ? last[0].slice(0, 10) : last[1].slice(0, 10), era = eraOn(d);
      const air = landed > eve, city = AIR[last[11]][2];
      if (!air && city === era.base) continue; // back home
      const cat = air ? 'transit_away' : last[6] === homeCC(era.base) ? 'domestic' : 'foreign';
      const i = byDate[d];
      if (i != null && !['U', 'N'].includes(nights[i][1])) continue; // GPS (or an inference) already places this night
      const row = [d, CAT[cat], air ? -1 : placeOf(last[11]), eraIdx(era.base), 0, 2];
      if (i != null) nights[i] = row; else nights.push(row);
      t.nightsList.push({ date: d, category: cat, area: air ? '' : city, stay: '', inferred: false, fromRecords: true });
      filled++;
    }
  }
  nights.sort((a, b) => a[0].localeCompare(b[0]));
  if (filled) console.log('Nights from your records (documented trips, placed by their flights): ' + filled);
}
trips.sort((a, b) => b.leave.localeCompare(a.leave));
// text: notes and documented records (lodging, flights, places), searchable but not displayed.
const recText = t => [t.note, ...(t.documented || []).flatMap(d => [d.place, d.purpose, d.lodging, d.flights, d.notes])].filter(x => x && x !== 'unknown').join(' ').replace(/\s+/g, ' ').slice(0, 2000);
const tripsData = trips.map(t => ({ id: t.id, title: t.title, short: t.short || '', route: t.route || '', leave: t.leave, back: t.back, nights: t.nights, org: t.org, purpose: t.purpose, status: t.status, countries: t.countries, areas: t.areas.slice(0, 4), km: t.km, flights: t.flights, text: recText(t) }));

// ---------- layout ----------
const NAV = [['', 'Map'], ['trips/', 'Trips'], ['stats/', 'Statistics'], ['journal/', 'Journal'], ['review/', 'Review']];
function page({ title, active, body, depth = 0, kind = '', leaflet = false, wide = false, search = false, fstats = false }) {
  const up = depth ? '../'.repeat(depth) : './';
  const nav = NAV.map(([href, label]) => `<a href="${up}${href}"${active === label ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="noindex,nofollow">
<link rel="icon" type="image/svg+xml" href="${up}assets/icon.svg"><link rel="icon" type="image/png" sizes="192x192" href="${up}assets/icon-192.png">
<link rel="apple-touch-icon" href="${up}assets/icon-180.png"><link rel="manifest" href="${up}manifest.webmanifest">
<meta name="apple-mobile-web-app-title" content="Trips"><meta name="application-name" content="Trips">
<meta name="theme-color" content="#172b27">
<script>try{var t=localStorage.getItem('trips-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}</script>
${leaflet ? `<link rel="stylesheet" href="${up}assets/vendor/leaflet.css">` : ''}<link rel="stylesheet" href="${up}assets/site.css"></head>
<body data-page="${kind}" data-root="${up}">
<header class="top"${SINCE ? ` data-since-view="${esc(JSON.stringify(SINCE))}"` : ''}><a class="brand" href="${up}"><img class="mono" src="${up}assets/icon.svg" alt="" width="34" height="34"><span>${esc(SITE.brand || 'my')} <em>/ trips</em></span></a>
<nav class="nav" aria-label="Sections">${nav}</nav>
${kind === 'search' ? '' : `<form class="hsearch" action="${up}search/" role="search"><input type="search" name="q" placeholder="Search" aria-label="Search places, trips and flights" enterkeyhint="search" autocomplete="off"><button type="submit" aria-label="Search">⌕</button></form>`}
<span class="fresh" data-through="${dataEnd}"><span>Data through <strong>${fmt(dataEnd)}</strong></span><span class="stale" data-stale hidden></span></span>
<button type="button" class="theme" data-theme-toggle aria-label="Color theme: automatic" title="Color theme">◐</button></header>
<main class="${wide ? 'wide' : ''}">${body}</main>
<footer class="foot"><a href="${up}about/">How it's calculated</a><a href="${up}export/">Export</a><span>Private archive · read-only</span>${named.length ? '<span class="gm-attr">Place names: Google Maps</span>' : ''}<a href="/cdn-cgi/access/logout">Sign out</a></footer>
${leaflet ? `<script src="${up}assets/vendor/leaflet.js"></script>` : ''}${search ? `<script src="${up}assets/search.js"></script>` : ''}${fstats ? `<script src="${up}assets/flightstats.js"></script>` : ''}<script src="${up}assets/app.js"></script></body></html>`;
}
const tag = t => t.status === 'confirmed' ? '<span class="tag ok">Confirmed</span>' : t.status === 'documented' ? '<span class="tag doc">Documented</span>' : '<span class="tag">Unconfirmed</span>';
const orgTag = o => o ? `<span class="org">${esc(o)}</span>` : '';
const CATN = { foreign: 'Abroad', domestic: 'Home country, away', base: 'Home', unknown: 'Unknown', transit: 'In the air', transit_away: 'In the air', nodata: 'No data' };
const periodBar = `<div class="period" data-period><div class="chips" role="group" aria-label="Period"></div><div class="dates"><label class="custom">From <input type="date" data-from></label><label class="custom">To <input type="date" data-to></label></div></div>`;

// ---------- pages ----------
function mapPage() {
  const body = `<section class="maphead"><div><p class="eyebrow">Map</p><h1>Where I've been</h1></div>${periodBar}</section>
<div class="controls mapctl" data-mapctl><div class="sheethead"><h2>Filters</h2><button type="button" class="btn" data-filters-done>Done</button></div><div class="sheetdates" data-sheetdates></div>
<label>View <select data-level><option value="country">Countries</option><option value="region">Regions</option><option value="city" selected>Cities</option><option value="stop">Individual stops</option></select></label>
<label>Measure <select data-measure><option value="nights" selected>Nights away</option><option value="days">Days with records</option><option value="visits">Visit records</option></select></label>
<label>Style <select data-style><option value="size" selected>Circle size</option><option value="color">Circle color</option><option value="heat">Heat grid</option></select></label>
<label class="check"><input type="checkbox" data-home> Include home</label>
<label class="check"><input type="checkbox" data-paths> Recorded paths</label>
<label class="check"><input type="checkbox" data-flights> Flights</label></div>
<div class="mapgrid"><div class="map-box"><div id="map" class="map tall" aria-label="Map of recorded places"></div><button type="button" class="btn mapfilters" data-filters aria-haspopup="dialog">Filters</button><div class="pcard" data-pcard hidden></div><p class="map-hint">Click the map to zoom with the scroll wheel.</p></div>
<aside class="panel-side"><div class="otd" data-otd hidden></div><div class="sumline" data-summary></div><ol class="rank" data-rank></ol></aside></div>
<div class="sheet" data-sheet role="dialog" aria-modal="true" aria-label="Visits" hidden><div class="sheetbox"><button type="button" class="closex" data-sheet-close aria-label="Close">×</button><div data-sheet-body></div></div></div>`;
  return page({ title: SITE.title || 'Trips', active: 'Map', body, kind: 'map', leaflet: true, wide: true });
}
function tripsPage() {
  const body = `<section class="hero"><p class="eyebrow">Trips</p><h1>Every trip, by year</h1>
<p class="lede">Trips are runs of nights away from home, named from your records (${SITE.recordsText || 'documented trips'}) or from GPS when nothing else matches. Unconfirmed names are proposals until you confirm them on the Review page.</p></section>
<div class="controls"><label>Search <input type="search" data-q placeholder="${esc(SITE.tripsPlaceholder || 'Place, city, month, “restaurants 2024”…')}" autocomplete="off"></label>
<label>Year <select data-year><option value="">All years</option>${SINCE ? `<option value="${SINCE.id}">${esc(SINCE.name)}</option>` : ''}</select></label>
<div class="chips" data-org role="group" aria-label="For"></div>
<label>Status <select data-status><option value="">All</option><option value="confirmed">Confirmed</option><option value="proposed">Unconfirmed</option><option value="documented">Documented only</option></select></label>
<span class="toggle" data-names role="group" aria-label="Trip names"><button type="button" data-n="cities">Cities</button><button type="button" data-n="airports">Airports</button><button type="button" data-n="full">Full names</button></span></div>
<div class="qchips" data-tchips></div><p class="count" data-count></p><div data-list></div>`;
  return page({ title: 'Trips · Trips', active: 'Trips', body, depth: 1, kind: 'trips', search: true });
}
function statsPage() {
  const body = `<section class="hero"><p class="eyebrow">Statistics</p><h1>Nights, trips and flights</h1>${periodBar}<p class="yirlink"><a href="../year/">Year in review ›</a></p></section>
<div class="kpis" data-kpis></div>
<section class="fjourney"><h2 class="sech">My flight journey</h2><div data-fj><p class="hint">Loading flights…</p></div></section>
<h2 class="sech" id="table">Table and CSV</h2>
<div class="controls"><label>Group by <select data-group><option value="year" selected>Year</option><option value="quarter">Quarter</option><option value="month">Month</option><option value="country">Country</option><option value="city">City</option><option value="trip">Trip</option><option value="org">Purpose (${ORGS.map(o => esc(o.name)).join(', ')})</option></select></label>
<button type="button" class="btn" data-csv>Export table (CSV)</button><button type="button" class="btn ghost" data-flightcsv>Export flights (CSV)</button></div>
<section class="block"><div class="scroll"><table class="data" data-table></table></div><p class="hint" data-note></p></section>`;
  return page({ title: 'Statistics · Trips', active: 'Statistics', body, depth: 1, kind: 'stats', wide: true, fstats: true });
}
// Year in review: one page, years as chips, two styles (Cards, Story), rendered in the browser.
function yearPage() {
  const body = `<section class="hero compact"><p class="eyebrow">Year in review</p><div class="yirtop"><div class="uchips" data-ychips></div><span class="toggle" data-ystyle role="group" aria-label="Style"><button type="button" data-s="cards">Cards</button><button type="button" data-s="story">Story</button></span></div></section>
<div data-yir><p class="hint">Loading…</p></div>`;
  return page({ title: 'Year in review · Trips', active: 'Statistics', body, depth: 1, kind: 'year', wide: true, fstats: true });
}
function journalPage() {
  const tod = [['', 'Any time'], ['5-10', 'Morning (5–10 h)'], ['11-16', 'Midday (11–16 h)'], ['17-23', 'Evening (17–23 h)'], ['0-4', 'Night (0–4 h)']];
  const body = `<section class="hero compact"><p class="eyebrow">Journal</p><h1>Day by day</h1>
<div class="jtools"><div class="monthnav"><button type="button" class="btn ghost" data-prev aria-label="Previous month">←</button><select data-month aria-label="Month"></select><button type="button" class="btn ghost" data-next aria-label="Next month">→</button></div>
<label class="goto">Go to date <input type="date" data-goto></label></div>
<form class="jsearch" data-jsearch role="search"><input type="search" data-jq placeholder="${esc(SITE.journalPlaceholder || 'Search: restaurants, hotels 2024…')}" aria-label="Search the journal" enterkeyhint="search" autocomplete="off"><button class="btn" type="submit">Search</button><button class="btn ghost" type="button" data-jclear hidden>Clear</button></form>
<details class="jfilters" data-jfilters><summary>Filters</summary><div class="fgrid">
<label>From <span class="frow2"><input type="date" data-f="from">${SINCE ? `<button type="button" class="linkbtn" data-since="${SINCE.from}">${esc(SINCE.name)}</button>` : ''}</span></label><label>To <input type="date" data-f="to"></label>
<label>City <select data-f="city"><option value="">Any city</option></select></label><label>Country <select data-f="country"><option value="">Any country</option></select></label>
<label>Place type <select data-f="type"><option value="">Any type</option></select></label><label>Trip <select data-f="trip"><option value="">Any trip</option></select></label>
<label>For <select data-f="org"><option value="">Anyone</option>${ORGS.map(o => `<option>${esc(o.name)}</option>`).join('')}</select></label>
<label>Time of day <select data-f="tod">${tod.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label></div></details>
<div class="qchips" data-chips></div></section>
<p class="count" data-jcount></p><div data-days></div>`;
  return page({ title: 'Journal · Trips', active: 'Journal', body, depth: 1, kind: 'journal', search: true, leaflet: true });
}
function searchPage() {
  const ex = SITE.searchExamples || ['restaurants last month', 'hotels 2024', 'museos el año pasado'];
  const body = `<section class="hero compact"><p class="eyebrow">Search</p><h1>Find a place, a trip or a flight</h1>
<form class="bigsearch" action="./" role="search"><input type="search" name="q" data-sq placeholder="${esc(SITE.searchPlaceholder || ('Try: ' + ((SITE.searchExamples || [])[0] || 'restaurants last month')))}" aria-label="Search places, trips and flights" enterkeyhint="search" autocomplete="off"><button class="btn" type="submit">Search</button></form>
<div class="qchips" data-chips></div>
<p class="hint examples" data-examples>Ask in Spanish or English. Examples: ${ex.map(q => `<a href="?q=${encodeURIComponent(q)}">${esc(q)}</a>`).join(' · ')}</p></section>
<p class="count" data-scount></p><div data-results></div>`;
  return page({ title: 'Search · Trips', active: '', body, depth: 1, kind: 'search', search: true });
}
// Review without Excel: the workbook's rows (review-items.json, same IDs) with ✓/✗ and a note,
// saved in this browser and downloaded as JSON for pipeline/import-answers.py. Nothing is written to a server.
const reviewItemsPath = path.join(work, 'review-items.json');
const reviewItems = fs.existsSync(reviewItemsPath) ? J(reviewItemsPath) : null;
function reviewPage() {
  const by = {}; for (const r of inferences) by[r.confidence] = (by[r.confidence] || 0) + 1;
  const pending = trips.filter(t => t.status === 'proposed').length;
  if (!reviewItems) {
    const rows = [...inferences].sort((a, b) => b.date.localeCompare(a.date)).map(r =>
      `<tr><td>${range(r.evening, r.date)}</td><td>${esc(r.placeEn)}</td><td><span class="conf c-${r.confidence}">${{ high: 'High', medium: 'Medium', low: 'Low' }[r.confidence]}</span></td><td>${esc(r.rationaleEn)}</td></tr>`).join('');
    return page({ title: 'Review · Trips', active: 'Review', depth: 1, body: `<section class="hero"><p class="eyebrow">Review</p><h1>What still needs confirming</h1></section><section class="block"><div class="scroll"><table class="data"><thead><tr><th>Night</th><th>Proposal</th><th>Confidence</th><th>Why</th></tr></thead><tbody>${rows}</tbody></table></div></section>` });
  }
  const CONF = { high: 'High', medium: 'Medium', low: 'Low' };
  const conf = c => c ? `<span class="conf c-${esc(c)}">${CONF[c] || esc(c)}</span>` : '';
  const ev = list => list && list.length ? `<details class="rev"><summary>Evidence</summary><ul>${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
  const acts = `<div class="racts"><button type="button" class="rbtn yes" data-ans="yes" aria-pressed="false">✓ Yes</button><button type="button" class="rbtn no" data-ans="no" aria-pressed="false">✗ No</button><textarea rows="1" placeholder="What happened (if ✗)" aria-label="What happened"></textarea></div>`;
  const it = (id, head, body) => `<article class="ritem" data-id="${esc(id)}"><div class="rhead">${head}</div>${body}${acts}</article>`;
  const NCAT = { foreign: 'Abroad', domestic: 'Home country, away', base: 'Home', transit_away: 'In the air' };
  const R = reviewItems.items, S = k => R.filter(i => i.sheet === k);
  const sections = [
    ['nights', 'Uncertain nights', 'Is the proposed place right? ✓ confirms it; ✗ and tell what happened.', S('nights').map(i => it(i.id,
      `<strong>${range(i.evening, i.date)}</strong>${conf(i.confidence)}${i.counted ? '<span class="inf">counted on the site</span>' : ''}`,
      `<p class="rprop">${esc(i.place)} <small>${NCAT[i.category] || esc(i.category)}</small></p><p class="rwhy">${esc(i.why)}</p>${ev(i.evidence)}`))],
    ['trips', 'Trips to name', '✓ confirms the suggested name and who it was for.', S('trips').map(i => it(i.id,
      `<strong>${esc(i.name)}</strong>${conf(i.confidence)}${i.org ? `<span class="org">${esc(i.org)}</span>` : ''}`,
      `<p class="rwhy">${range(i.leave, i.back)} · ${i.nights} ${i.nights === 1 ? 'night' : 'nights'} · ${esc(i.areas.join(', '))}${i.countries.length ? ' · ' + esc(i.countries.join(', ')) : ''}${i.inferred ? ` · ${i.inferred} inferred` : ''}${i.unknown ? ` · ${i.unknown} unknown` : ''}</p>${i.purpose ? `<p class="rprop">${esc(i.purpose)}</p>` : ''}<p class="rsrc">${i.sources.length ? esc(i.sources.join(' · ')) : 'GPS only'}</p>`))],
    ['conflicts', 'Documented trips where GPS says home', '✓ means GPS is right.', S('conflicts').map(i => it(i.id,
      `<strong>${esc(i.place)}</strong>${i.org ? `<span class="org">${esc(i.org)}</span>` : ''}`,
      `<p class="rwhy">Documented ${range(i.start, i.end)} · GPS at home: ${i.homeNights.map(fmt).join(', ')} (${i.homeNights.length} of ${i.nights})</p><p class="rprop">${esc(i.reading)}</p><p class="rsrc">${esc(i.source)}</p>`))],
    ['confirm', 'Possible trips from your search', '✓ means the suggestion is right.', S('confirm').map(i => it(i.id,
      `<strong>${esc(i.city)}, ${esc(i.country)}</strong>${i.from ? `<span class="rwhen">${range(i.from, i.to)}</span>` : '<span class="rwhen">no exact date</span>'}`,
      `<p class="rprop">Suggestion: ${esc(i.suggestion)}</p><p class="rwhy">${esc(i.purpose)}. ${esc(i.gps)}</p><details class="rev"><summary>What the search found</summary><p>${esc(i.found)}</p></details>`))],
    ['groups', 'Google movement errors', '✓ accepts the proposal for the whole group.', S('groups').map(i => it(i.id,
      `<strong>${esc(i.title)}</strong><span class="rwhen">${n0(i.count)} segments · ${range(i.from, i.to)}</span>`,
      `<p class="rprop">Proposal: ${esc(i.proposal)}</p><p class="rwhy">${i.examples.map(esc).join(' · ')}${i.count > 4 ? ' …' : ''}</p>`))],
  ].filter(x => x[3].length);
  const total = R.length;
  const body = `<section class="hero"><p class="eyebrow">Review</p><h1>What still needs confirming</h1>
<p class="lede">Answer each row with ✓ or ✗ and, when it is ✗, a few words on what happened. Answers stay in this browser until you download them; hand the file over the same way as the workbook. The site itself never changes until it is rebuilt with your answers.</p></section>
<div class="kpis"><div class="kpi"><b>${inferences.length}</b><span>uncertain nights${REVIEW_FROM ? ' since ' + MON[+REVIEW_FROM.slice(5, 7) - 1] + ' ' + REVIEW_FROM.slice(0, 4) : ''}</span><small>${by.high || 0} high · ${by.medium || 0} medium · ${by.low || 0} low confidence</small></div>
<div class="kpi"><b>${pending}</b><span>unconfirmed trips</span><small>name and who it was for</small></div></div>
<div class="rbar" data-rbar><span data-progress>0 of ${total} answered</span><label class="check"><input type="checkbox" data-onlyopen> Only unanswered</label><button type="button" class="btn" data-download>Download answers</button><button type="button" class="linkbtn" data-clear>Clear</button></div>
<p class="hint" data-rnote hidden></p>
<div data-review data-workbook="${esc(reviewItems.workbook)}" data-through="${dataEnd}">${sections.map(([k, title, q, html], i) => `<details class="rsec" data-sec="${k}"${i === 0 ? ' open' : ''}><summary><h2>${esc(title)}</h2><span class="rcount" data-count="${k}">0 of ${html.length}</span></summary><p class="hint rq">${esc(q)}</p>${html.join('')}</details>`).join('')}</div>
<p class="hint">Also in the workbook <code>${esc(reviewItems.workbook)}</code>, same rows and IDs. Either one can be handed over.</p>`;
  return page({ title: 'Review · Trips', active: 'Review', body, depth: 1, kind: 'review' });
}
function aboutPage() {
  const body = `<section class="hero"><p class="eyebrow">How it's calculated</p><h1>What the numbers mean</h1></section>
<section class="block prose"><h2>Nights</h2><p>A night counts where you were at 3 a.m., according to the Google visit that contains that moment. "Away" includes abroad, your home country more than 25 km from home, and nights in the air. With no record at 3 a.m., the night is unknown until confirmed.</p>
<h2>Home bases</h2><p>${SITE.homeBasesHtml || homeBasesText()}</p>
<h2>Gaps</h2><p>${SITE.gapsHtml || gapsText()}</p>
<h2>Flights and distance</h2><p>Air distance is straight-line between endpoints, not airline miles. Google sometimes records a flight as driving; when distance and speed are only possible by air, the segment counts as a flight and is marked "detected". Segments Google flags as inconsistent stay out of distance totals until reviewed.</p>
<h2>Trips</h2><p>A trip is a run of nights away. Names come from your records first (${SITE.recordsTextLong || SITE.recordsText || 'documented trips, calendar'}), GPS otherwise. Places show the nearest large city (${SITE.metroExample || 'the city rather than one of its suburbs'}).</p>
<h2>Source</h2><p>Google Timeline export with data through ${fmt(dataEnd)} (${n0(history.recordCount)} records since ${fmt(history.dateRange.displayStart)}), plus your saved corrections.</p>
<p><strong>Updated ${fmt(today)}.</strong> ${SITE.refreshHtml || 'To refresh: export Timeline from Google Maps on the phone, copy it to the computer and run <code>pipeline/refresh.sh</code>.'} The header warns when the data is more than 30 days old.</p></section>`;
  return page({ title: "How it's calculated · Trips", active: '', body, depth: 1 });
}
function exportPage(files) {
  const li = files.map(f => `<li><a class="btn" href="./${f.name}" download>${esc(f.label)}</a><span>${esc(f.desc)} · ${f.mb} MB</span></li>`).join('');
  const body = `<section class="hero"><p class="eyebrow">Export</p><h1>Take the whole archive with you</h1>
<p class="lede">Two files, so the archive can move to another service. Data through ${fmt(dataEnd)}.</p></section>
<section class="block"><ul class="downloads">${li}</ul>
<p class="hint">Statistics tables and the flights list also export as CSV from the Statistics page, for the period and grouping on screen.</p></section>`;
  return page({ title: 'Export · Trips', active: '', body, depth: 1 });
}

// ---------- trip pages ----------
function docBlock(t) {
  const clean = s => s && s !== 'unknown' ? s : '';
  const ds = (t.documented || []).filter(d => clean(d.flights) || clean(d.lodging) || clean(d.purpose));
  if (!ds.length) return '';
  return `<section class="block"><h2>From your records</h2>${ds.map(d => `<div class="docitem"><p class="when">${range(d.start, d.end)} · ${esc(d.place)}</p>
${clean(d.purpose) ? `<p><strong>Purpose:</strong> ${esc(d.purpose)}${d.org ? ' (' + esc(d.org) + ')' : ''}</p>` : ''}
${clean(d.lodging) ? `<p><strong>Lodging:</strong> ${esc(d.lodging.split(' | ').join(' · '))}</p>` : ''}
${clean(d.flights) ? `<p><strong>Flights:</strong> ${esc(d.flights.split('; ').join(' · '))}</p>` : ''}
${clean(d.notes) && /personal/i.test(d.org || t.org || '') ? `<p class="hint">${esc(d.notes)}</p>` : ''}</div>`).join('')}</section>`;
}
function tripMapData(t) {
  const a = Date.parse(t.leave + 'T00:00:00Z') - 6 * 3600e3, b = Date.parse(t.back + 'T23:59:59Z') + 30 * 3600e3;
  let pts = [];
  for (let y = +t.leave.slice(0, 4); y <= +t.back.slice(0, 4); y++) {
    const f = path.join(assets, 'paths', `${y}.json`); if (!fs.existsSync(f)) continue;
    for (const p of J(f)) if (p.endMs >= a && p.startMs <= b) pts.push(...p.points.filter(q => q[2] >= a && q[2] <= b));
  }
  pts.sort((p, q) => p[2] - q[2]);
  const step = Math.max(1, Math.ceil(pts.length / 1500));
  const home = eraOn(t.leave).home;
  const vs = top.filter(v => v.endMs >= a && v.startMs <= b && v.durationMinutes >= 30)
    .map(v => { const nm = nameOf(v); const label = nm ? (nm[2] === 'l' ? 'Near ' : '') + nm[0] + ' · ' + metroOf(String(v.cityId)) : metroOf(String(v.cityId));
      return [v.lat, v.lon, label, v.start.slice(0, 16).replace('T', ' '), km([v.lat, v.lon], home) > 30 ? 1 : 0]; });
  return { path: pts.filter((_, i) => i % step === 0).map(p => [p[0], p[1]]), visits: vs };
}
// Day by day: the night after each day, keyed by the morning date: [area, hotel, type, note].
function dbdData(t) {
  const nights = {};
  for (const n of t.nightsList) nights[n.date] = [n.area || '', n.stay || '', CATN[n.category] || n.category || '', n.inferred ? (n.tentative ? 'counted, pending your review' : 'inferred') : ''];
  return { leave: t.leave, back: t.back, nights };
}
function tripPage(t) {
  const rows = t.nightsList.map(n => {
    const ev = new Date(D(n.date).getTime() - 86400e3).toISOString().slice(0, 10);
    return `<tr><td>${range(ev, n.date)}</td><td>${esc(n.area || '—')}${n.stay ? `<small class="stay">${esc(n.stay)}</small>` : ''}</td><td>${CATN[n.category] || n.category}${n.inferred ? ` <span class="inf" title="Inferred; ${n.confidence} confidence">${n.tentative ? 'counted, pending your review' : 'inferred'}</span>` : ''}${n.fromRecords ? ' <span class="inf" title="Placed by the flights in your records; no GPS for this night">from your records</span>' : ''}</td></tr>`;
  }).join('');
  const fl = t.flightRows.map(f => { const extra = [FS.delayText(f), f[12]?.n, f[12]?.al ? 'also sold as ' + f[12].al.join(', ') : ''].filter(Boolean).join(' · ');
    return `<li><strong>${esc(f[3])} → ${esc(f[4])}</strong><span>${fmt(f[0])}${FS.label(f) ? ' · ' + esc(FS.label(f)) : ''} · ${esc(FS.durText(f))} · ${n0(f[2] / 1.609344)} mi <small>${n0(f[2])} km</small>${f[7] ? ' · detected' : ''}${f[12]?.doc ? ' · documented' : ''}</span>${extra ? `<small class="fl-extra">${esc(extra)}</small>` : ''}</li>`; }).join('');
  const links = t.links.map(l => `<li><a href="${esc(l.url)}" rel="noreferrer">${esc(l.label)} ↗</a></li>`).join('');
  const hasMap = !t.historical;
  const body = `<p class="back"><a href="../">← All trips</a></p>
<section class="trip-head"><div class="trip-top">${tag(t)}${orgTag(t.org)}</div><h1>${esc(t.title)}</h1>
<p class="lede">${range(t.leave, t.back)} · ${t.nights ? t.nights + ' ' + (t.nights === 1 ? 'night' : 'nights') : 'day trip'}${t.countries.length ? ' · ' + esc(t.countries.join(', ')) : ''}</p>
${t.purpose ? `<p class="purpose">${esc(t.purpose)}</p>` : ''}
${t.status === 'proposed' ? '<p class="hint">Proposed name from your records. Confirm it on the <a href="../../review/">Review</a> page.</p>' : ''}
${t.historical ? `<p class="hint">Documented in your records; Google had too few records for this period to place the nights${t.flightRows.some(f => f[12]?.doc) ? ', so they are counted from the dates of your trips and booking emails, not GPS' : ''}.</p>` : ''}</section>
<div class="${hasMap ? 'trip-body' : 'side narrow'}">${hasMap ? `<div class="map-box"><div id="map" class="map" data-trip='${esc(JSON.stringify(tripMapData(t)))}' aria-label="Trip map"></div><p class="map-hint">Click the map to zoom with the scroll wheel.</p></div>` : ''}
<div class="side">${t.historical ? '' : `<section class="block"><h2>Day by day</h2><p class="hint dbd-hint">Open a day to see its stops${hasMap ? ' and highlight it on the map' : ''}.</p><div class="dbd" data-dbd='${esc(JSON.stringify(dbdData(t)))}'><p class="hint">Loading the days…</p></div></section>`}
${t.note ? `<section class="block"><h2>Notes</h2>${t.note.split(/\n\n+/).map(p => `<p>${esc(p)}</p>`).join('')}${links ? `<ul class="links">${links}</ul>` : ''}</section>` : ''}
${docBlock(t)}${fl ? `<section class="block"><h2>Flights</h2><ul class="flights">${fl}</ul></section>` : ''}
${rows ? `<section class="block"><h2>Nights</h2><table class="data"><thead><tr><th>Night</th><th>Where</th><th>Type</th></tr></thead><tbody>${rows}</tbody></table></section>` : ''}</div></div>`;
  return page({ title: `${t.title} · Trips`, active: 'Trips', body, depth: 2, kind: 'trip', search: true, leaflet: hasMap });
}

// ---------- write ----------
fs.rmSync(out, { recursive: true, force: true });
const put = (rel, content) => { const p = path.join(out, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); };
// The site's periods (All time, the year buttons) start at the oldest of the GPS records, a trip and a flight, so trips
// and flights from your records before Google had data are inside "All time" and have their own years.
const firstDate = [history.dateRange.displayStart.slice(0, 10), ...trips.map(t => t.leave), ...flights.map(f => f[0].slice(0, 10))].sort()[0];
// Airline names by flight-number code ("CM" -> the name in your booking emails), the name you booked (marketing
// airline) most often written for that code; codes not in your emails stay as codes on the site.
const airlineNames = (() => {
  const votes = {};
  for (const r of REG?.rows || []) { const c = /^([A-Z0-9]{2}) /.exec(r.no || '')?.[1], n = (r.brand || r.airline || '').trim(); if (c && n) (votes[c] ??= {})[n] = (votes[c][n] || 0) + 1; }
  return Object.fromEntries(Object.entries(votes).map(([c, v]) => [c, Object.entries(v).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]]));
})();
const meta = { dataThrough: dataEnd, updatedOn: today, firstDate, bases: nightsData.eras.map(e => ({ base: e.base, start: e.start, end: e.end, home: e.home })), gap: GAP ? [GAP.from, GAP.to] : null,
  gapNote: GAP ? GAP.note || '' : '', orgs: ORGS.map(o => o.name), orgWords: Object.fromEntries(ORGS.flatMap(o => (o.words || [o.name.toLowerCase()]).map(w => [w, o.name]))),
  aliases: CFG.placeAliases || {}, map: CFG.map || null, refreshHint: SITE.refreshHint || '', sinceView: SINCE, countryNames: CFG.countryNames || {}, airlines: airlineNames, answersFormat: ((CFG.formats || {}).prefix || 'timeline-trips') + '-review-answers' };
put('data/meta.json', JSON.stringify(meta));
put('data/places.json', JSON.stringify(places));
put('data/visits.json', JSON.stringify(visits));
put('data/named.json', JSON.stringify(named));
put('data/calendar.json', JSON.stringify(calendarStops));
put('data/nights.json', JSON.stringify(nights));
put('data/flights.json', JSON.stringify(flights));
put('data/modes.json', JSON.stringify(modes));
put('data/trips.json', JSON.stringify(tripsData));
// Days in each country (pipeline/count-days.py): [date, "AA,BB", "AA" (bridged), "AA" (country of that 03:00 night)],
// only dates with presence. The night's country comes from nights.json, so home nights without a named place count too.
const daysPath = path.join(work, 'days.json');
if (fs.existsSync(daysPath)) {
  const dj = J(daysPath);
  const nightCc = Object.fromEntries(nightsData.nights.filter(n => n.country && !['unknown', 'transit', 'no_data'].includes(n.category)).map(n => [n.date, n.country]));
  put('data/days.json', JSON.stringify({ countries: dj.countries, rule: dj.rule, days: Object.entries(dj.days).map(([d, x]) => [d, x.c.join(','), (x.b || []).join(','), nightCc[d] || '']) }));
}
put('data/airports.json', JSON.stringify(airportsOut));
for (const f of fs.readdirSync(path.join(assets, 'paths'))) {
  const ps = J(path.join(assets, 'paths', f)).map(p => [Math.round(p.startMs / 1000), p.points.filter((_, i) => i % 2 === 0).map(q => [q[0], q[1]])]);
  put(`data/paths/${f}`, JSON.stringify(ps));
}
const files = [];
if (fs.existsSync(exportDir)) for (const f of fs.readdirSync(exportDir)) {
  put(`export/${f}`, fs.readFileSync(path.join(exportDir, f)));
  const mb = (fs.statSync(path.join(exportDir, f)).size / 1048576).toFixed(1);
  files.push(f.startsWith('timeline-')
    ? { name: f, label: 'Timeline (Google format)', desc: 'Every segment in Google Timeline’s own JSON format, with your corrections applied and marked under "' + CORR_KEY + '"', mb }
    : { name: f, label: 'Trips archive', desc: 'Home bases, every night, trips, documented trips, saved corrections and notes', mb });
}
files.sort((a, b) => b.label.localeCompare(a.label));
put('index.html', mapPage());
put('trips/index.html', tripsPage());
for (const t of trips) put(`trips/${t.slug}/index.html`, tripPage(t));
put('stats/index.html', statsPage());
put('year/index.html', yearPage());
put('journal/index.html', journalPage());
put('search/index.html', searchPage());
put('review/index.html', reviewPage());
put('about/index.html', aboutPage());
put('export/index.html', exportPage(files));
put('assets/site.css', fs.readFileSync(path.join(here, 'src/site.css'), 'utf8'));
// Icons: config "site.iconDir" (icon.svg, icon-180/192/512.png) replaces the neutral pin shipped here.
const ICONS = SITE.iconDir ? fromCfg(SITE.iconDir) : null;
put('assets/icon.svg', fs.readFileSync(ICONS ? path.join(ICONS, 'icon.svg') : path.join(here, 'src/icon.svg'), 'utf8'));
for (const s of [180, 192, 512]) put(`assets/icon-${s}.png`, fs.readFileSync(path.join(ICONS || path.join(here, 'icons'), `icon-${s}.png`)));
put('manifest.webmanifest', JSON.stringify({ name: SITE.title || 'Trips', short_name: 'Trips', start_url: './', scope: './', display: 'standalone',
  background_color: '#172b27', theme_color: '#172b27', icons: [{ src: 'assets/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'assets/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'assets/icon.svg', sizes: 'any', type: 'image/svg+xml' }] }));
put('assets/app.js', fs.readFileSync(path.join(here, 'src/app.js'), 'utf8'));
put('assets/flightstats.js', fs.readFileSync(path.join(here, 'src/flightstats.js'), 'utf8'));
put('assets/worlddots.json', fs.readFileSync(path.join(here, 'src/worlddots.json'), 'utf8'));
put('assets/search.js', fs.readFileSync(path.join(here, 'src/search.js'), 'utf8'));
for (const f of ['leaflet.js', 'leaflet.css']) put(`assets/vendor/${f}`, fs.readFileSync(path.join(here, 'vendor', f)));
if (unmatchedAirports.size) console.log('Flight endpoints with no airport within 60 km (add them to the airports file if real):', [...unmatchedAirports].join(', '));
console.log(JSON.stringify({ trips: trips.length, flights: flights.length, visits: visits.length, nights: nights.length, places: places.length, exportFiles: files.map(f => f.name + ' ' + f.mb + 'MB') }));
