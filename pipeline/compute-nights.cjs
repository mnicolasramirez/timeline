// Compute nightly classification with the site's own statistics-core.js logic.
// Inputs: refreshed assets folder, saved archive state (reviews), confirmed night overrides.
// Adds one rule: a ground-labelled movement that is physically impossible on the
// ground (endpoints >= 150 km apart at 200-1100 km/h, under 18 h) counts as an automatic flight.
// Usage: node compute-nights.cjs <assets> <state.json> <overrides.json> <out.json>
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const [assets, statePath, overridesPath, outPath] = process.argv.slice(2);
const lib = path.join(__dirname, 'lib');
global.window = global;
const C = require(path.join(lib, 'explore-core.js'));
global.TimelineCore = C;
const S = require(path.join(lib, 'statistics-core.js'));
function loadWindowJs(file) { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx); return ctx.window; }
const history = loadWindowJs(path.join(assets, 'history.js')).TIMELINE_HISTORY;
const detail = loadWindowJs(path.join(assets, 'detail.js')).TIMELINE_DETAIL;
const geography = loadWindowJs(path.join(assets, 'geography.js')).TIMELINE_GEOGRAPHY;
const movements = JSON.parse(fs.readFileSync(path.join(assets, 'movements.json'), 'utf8'));
const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
const overrides = JSON.parse(fs.readFileSync(overridesPath, 'utf8'));

const reviews = state.reviews || {};
const autoFlights = [];
for (const m of movements.records) {
  const eff = C.effectiveMovement(m, reviews[m.id]);
  if (eff.reviewed || m.reconstructed || m.supersededBy || eff.effectiveMode === 'flying') continue;
  if (m.endpointMeters >= 150000 && m.endpointSpeedKmh >= 200 && m.endpointSpeedKmh <= 1100 && m.durationMinutes <= 1080) {
    autoFlights.push(m.id);
  }
}
// An automatic flight behaves like a reviewed mode change to flying with endpoint distance.
const effectiveReviews = { ...reviews };
for (const id of autoFlights) {
  const m = movements.records.find(r => r.id === id);
  effectiveReviews[id] = { mode: 'flying', distanceMeters: m.endpointMeters, exclude: false, auto: true };
}
// Home bases come from the config ("homes"): one era per home, in date order. A night is "home" when
// 03:00 falls inside a visit within homeRadiusKm of that era's home point, in the home country.
// The first home starts with the data and the last one runs to the end of the data unless dated.
const CFG = JSON.parse(fs.readFileSync(process.env.TRIPS_CONFIG || 'trips.config.json', 'utf8'));
const ERAS = CFG.homes.map((h, i, all) => ({
  home: [h.lat, h.lon], homeCountry: h.country,
  start: h.from || history.dateRange.displayStart.slice(0, 10),
  end: h.to || history.dateRange.displayEnd.slice(0, 10),
  base: h.name,
}));
if (CFG.homeRadiusKm) S.policy.domesticRadiusKm = CFG.homeRadiusKm;
const GAPS = CFG.dataGaps || []; // intervals with no Google records at all: nights there are "no data", not "unknown"
const air = S.effectiveAir(movements.records, effectiveReviews);
let nights = [];
for (const era of ERAS) {
  Object.assign(S.policy, { home: era.home, homeCountry: era.homeCountry, homeStart: era.start });
  const h = { ...history, dateRange: { ...history.dateRange, displayEnd: era.end } };
  const prepared = S.prepareNights(detail.visits, geography, h);
  const rows = S.nightRows(prepared, air, { start: era.start, end: era.end }, true, overrides);
  for (const n of rows) {
    n.base = era.base;
    const gap = n.category === 'unknown' && GAPS.find(g => n.date >= g.from && n.date <= g.to);
    if (gap) { n.category = 'nodata'; n.reason = gap.reason || 'No Google records in this period'; }
  }
  nights = nights.concat(rows);
}
const range = { start: ERAS[0].start, end: ERAS[ERAS.length - 1].end };
const byYear = {};
for (const n of nights) {
  const y = n.date.slice(0, 4);
  byYear[y] ??= { foreign: 0, domestic: 0, base: 0, unknown: 0, transit: 0, transit_away: 0, nodata: 0 };
  byYear[y][n.category]++;
}
const sample = movements.records.find(r => r.id === autoFlights[0]);
fs.writeFileSync(outPath, JSON.stringify({ range, policy: S.policy, eras: ERAS, autoFlights, nights, byYear }, null, 0));
console.log(JSON.stringify({ range, autoFlights: autoFlights.length, byYear, reviewShape: Object.values(reviews)[0], sampleAuto: sample && { id: sample.id, start: sample.start, mode: sample.mode, km: Math.round(sample.endpointMeters / 1000), speed: Math.round(sample.endpointSpeedKmh) } }, null, 1));
