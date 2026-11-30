// End to end: build the demo archive from its synthetic export and check what the pipeline concluded.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = path.join(repo, 'out', 'demo-home');
const J = p => JSON.parse(fs.readFileSync(p, 'utf8'));
let work, nights, trips, pub;

before(() => {
  execFileSync('bash', [path.join(repo, 'demo', 'run-demo.sh'), '--no-preview'], { stdio: 'pipe' });
  work = fs.readdirSync(home).filter(f => /^work-20\d\d-\d\d-\d\d$/.test(f) && f !== 'work-2000-01-01').sort().pop();
  work = path.join(home, work);
  nights = Object.fromEntries(J(path.join(work, 'nights.json')).nights.map(n => [n.date, n]));
  trips = J(path.join(work, 'trips-detected.json'));
  pub = path.join(home, 'public');
});

test('two home bases from the config, split on the move date', () => {
  const eras = J(path.join(work, 'nights.json')).eras;
  assert.deepEqual(eras.map(e => e.base), ['Melbourne', 'Wellington']);
  assert.equal(eras[0].end, '2024-06-30');
  assert.equal(eras[1].start, '2024-07-01');
});

test('nights at home are not counted as away, before and after the move', () => {
  assert.equal(nights['2023-05-10'].category, 'base');
  assert.equal(nights['2024-06-30'].base, 'Melbourne');
  assert.equal(nights['2024-07-01'].category, 'base');
  assert.equal(nights['2024-07-01'].base, 'Wellington');
});

test('the same city is abroad or domestic depending on the home of the time', () => {
  assert.equal(nights['2024-02-06'].category, 'foreign');   // Auckland while living in Melbourne
  assert.equal(nights['2024-09-11'].category, 'domestic');  // Auckland while living in Wellington
  assert.equal(nights['2023-10-21'].category, 'domestic');  // road trip on the coast, 140 km from home
  assert.equal(nights['2024-12-25'].category, 'foreign');   // back in Melbourne, now abroad
});

test('an overnight flight is a night in the air, and a gap in the data is a doubtful night', () => {
  assert.equal(nights['2025-03-10'].category, 'transit');
  assert.equal(nights['2025-04-12'].category, 'unknown');
  const inf = J(path.join(work, 'night-inferences.json')).map(r => r.date);
  assert.ok(inf.includes('2025-04-12'));
});

test('trips are detected and named from the documented trips', () => {
  const by = Object.fromEntries(trips.map(t => [t.leave, t]));
  assert.equal(trips.length, 7);
  assert.equal(by['2023-07-01'].suggestedName, 'Tokyo');
  assert.equal(by['2023-07-01'].suggestedOrg, 'Personal');
  assert.equal(by['2025-03-05'].suggestedOrg, 'Example Co.');
  assert.equal(by['2023-10-20'].matchConfidence, 'low'); // GPS only, nothing documented
});

test('the site is built with the config and no personal defaults', () => {
  for (const f of ['index.html', 'trips/index.html', 'stats/index.html', 'journal/index.html', 'review/index.html', 'data/meta.json', 'data/trips.json']) {
    assert.ok(fs.existsSync(path.join(pub, f)), f);
  }
  const meta = J(path.join(pub, 'data', 'meta.json'));
  assert.deepEqual(meta.orgs, ['Example Co.', 'Personal']);
  assert.equal(meta.bases.length, 2);
  assert.match(fs.readFileSync(path.join(pub, 'index.html'), 'utf8'), /Trips · Riley Morgan/);
  const exports = fs.readdirSync(path.join(pub, 'export'));
  assert.ok(exports.some(f => f.startsWith('timeline-')) && exports.some(f => f.startsWith('trips-archive-')));
});

// ---------- re-runs respect the owner's answers (pipeline/detect-trips.py) ----------
// A copy of the demo work folder; the original stays untouched for the other tests.
function workCopy() {
  const dir = fs.mkdtempSync(path.join(home, 'rerun-'));
  fs.cpSync(work, dir, { recursive: true });
  return dir;
}
function detect(dir) {
  execFileSync('python3', ['-I', path.join(repo, 'pipeline', 'detect-trips.py'), dir, path.join(dir, 'assets-refreshed')],
    { env: { ...process.env, TRIPS_CONFIG: path.join(repo, 'trips.example.json') }, stdio: 'pipe' });
  return { trips: J(path.join(dir, 'trips-detected.json')), rec: J(path.join(dir, 'trips-reconcile.json')), answers: fs.existsSync(path.join(dir, 'site-answers.json')) ? J(path.join(dir, 'site-answers.json')) : null };
}
function setNight(dir, d, fields) {
  const p = path.join(dir, 'nights.json'), n = J(p);
  Object.assign(n.nights.find(x => x.date === d), fields);
  fs.writeFileSync(p, JSON.stringify(n));
}

test('a confirmed trip keeps its dates and name when a new export moves its edges', () => {
  const dir = workCopy();
  // An answer saved before answers carried dates: the first run fills them in from its own detection.
  fs.writeFileSync(path.join(dir, 'site-answers.json'), JSON.stringify({ trips: { 'trip-2024-02-05': { status: 'confirmed', name: 'Auckland work week', org: 'Example Co.' } } }));
  let r = detect(dir);
  assert.deepEqual([r.answers.trips['trip-2024-02-05'].leave, r.answers.trips['trip-2024-02-05'].back], ['2024-02-05', '2024-02-08']);
  // Next export: GPS now puts the night of 4–5 Feb in Auckland too, so a fresh detection would start a day earlier.
  setNight(dir, '2024-02-05', { category: 'foreign', country: 'NZ', area: 'Auckland' });
  r = detect(dir);
  const t = r.trips.filter(x => x.leave <= '2024-02-08' && x.back >= '2024-02-04');
  assert.equal(t.length, 1);
  assert.equal(t[0].id, 'trip-2024-02-05');
  assert.deepEqual([t[0].leave, t[0].back, t[0].locked], ['2024-02-05', '2024-02-08', true]);
  assert.deepEqual(r.rec.dropped.map(x => x.detected), [['2024-02-04', '2024-02-08']]);
  // The build shows the confirmed name, not a suggestion.
  const out = path.join(dir, 'public');
  execFileSync('node', [path.join(repo, 'site', 'build.mjs'), dir, path.join(dir, 'assets-refreshed'), path.join(dir, 'site-answers.json')],
    { env: { ...process.env, TRIPS_CONFIG: path.join(repo, 'trips.example.json'), TRIPS_OUT: out }, stdio: 'pipe' });
  const built = J(path.join(out, 'data', 'trips.json')).find(x => x.id === 'trip-2024-02-05');
  assert.equal(built.title, 'Auckland work week');
  assert.equal(built.status, 'confirmed');
});

test('a period answered "not a trip" stays dismissed, and untouched trips are re-detected', () => {
  const dir = workCopy();
  fs.writeFileSync(path.join(dir, 'site-answers.json'), JSON.stringify({ trips: { 'trip-2023-10-20': { status: 'not-a-trip', leave: '2023-10-20', back: '2023-10-22' } } }));
  setNight(dir, '2023-10-20', { category: 'domestic', country: 'AU', area: 'Torquay' }); // the run now starts a night earlier
  const r = detect(dir);
  assert.ok(!r.trips.some(x => x.leave <= '2023-10-22' && x.back >= '2023-10-19'));
  assert.equal(r.rec.dropped[0].reason, 'inside a period answered "not a trip"');
  assert.ok(r.trips.some(x => x.id === 'trip-2023-07-01' && !x.locked)); // nobody answered it: plain re-detection
});

// ---------- days in each country (pipeline/count-days.py) ----------
test('days in country: travel days count twice, flyovers and short stops do not, silences are bridged', () => {
  const dir = fs.mkdtempSync(path.join(home, 'days-')), assets = path.join(dir, 'assets');
  fs.mkdirSync(path.join(assets, 'paths'), { recursive: true });
  const geo = { 2158177: { cityName: 'Melbourne', countryCode: 'AU', countryName: 'Australia', lat: -37.814, lon: 144.963 },
    1880252: { cityName: 'Singapore', countryCode: 'SG', countryName: 'Singapore', lat: 1.29, lon: 103.85 } };
  const V = (id, start, end, cityId) => ({ id, start, end, startMs: Date.parse(start), endMs: Date.parse(end), cityId: String(cityId) });
  const visits = [
    V('v1', '2025-03-05T06:00:00.000+11:00', '2025-03-05T09:00:00.000+11:00', 2158177),  // morning in Melbourne
    V('v2', '2025-03-05T20:00:00.000+08:00', '2025-03-05T23:00:00.000+08:00', 1880252),  // evening in Singapore
    V('v3', '2025-03-06T10:00:00.000+08:00', '2025-03-06T10:30:00.000+08:00', 1880252),  // 30 minutes: country yes, city no
    V('v4', '2025-03-10T10:00:00.000+08:00', '2025-03-10T12:00:00.000+08:00', 1880252),
    V('v5', '2025-03-14T10:00:00.000+08:00', '2025-03-14T12:00:00.000+08:00', 1880252)]; // 11–13 Mar: silence, bridged
  fs.writeFileSync(path.join(assets, 'geography.js'), 'window.TIMELINE_GEOGRAPHY=' + JSON.stringify(geo) + ';');
  fs.writeFileSync(path.join(assets, 'detail.js'), 'window.TIMELINE_DETAIL=' + JSON.stringify({ visits }) + ';');
  fs.writeFileSync(path.join(assets, 'movements.json'), JSON.stringify({ records: [] }));
  const t0 = Date.parse('2025-03-07T00:00:00Z');
  fs.writeFileSync(path.join(assets, 'paths', '2025.json'), JSON.stringify([{ points: [
    [-37.81, 144.96, t0],                 // Melbourne
    [0.92, 104.46, t0 + 4 * 3600e3],      // over Indonesia, ~1,300 km/h from Melbourne, ~800 km/h to Singapore: a flyover
    [1.29, 103.85, t0 + 4 * 3600e3 + 300e3]] }])); // Singapore, five minutes later
  fs.writeFileSync(path.join(dir, 'nights.json'), JSON.stringify({ nights: [] }));
  execFileSync('python3', ['-I', path.join(repo, 'pipeline', 'count-days.py'), dir, assets, path.join(repo, 'demo', 'geonames')], { stdio: 'pipe' });
  const d = J(path.join(dir, 'days.json')).days;
  assert.deepEqual(d['2025-03-05'].c, ['AU', 'SG']);
  assert.deepEqual(Object.keys(d['2025-03-05'].cities).sort(), ['1880252', '2158177']);
  assert.deepEqual(d['2025-03-06'], { c: ['SG'], cities: {} });
  assert.ok(!d['2025-03-07'].c.includes('ID'));
  assert.deepEqual(d['2025-03-12'], { c: ['SG'], b: ['SG'], cities: {} });
});

test('automatic names follow the route of nights, in order, with suburbs joined to their city', () => {
  const dir = workCopy();
  setNight(dir, '2023-07-03', { area: 'Hotel Example' });                 // a hand-entered place name: skipped
  setNight(dir, '2023-07-05', { area: 'Singapore', country: 'SG' });
  setNight(dir, '2023-07-06', { area: 'Singapore', country: 'SG' });
  setNight(dir, '2023-07-07', { area: 'Asakusa', country: 'JP' });        // a Tokyo area: reads as Tokyo
  const t = detect(dir).trips.find(x => x.leave === '2023-07-01');
  assert.equal(t.autoName, 'Tokyo > Singapore > Tokyo');
  assert.equal(t.autoNameFrom, 'route');
});

test('the demo archive counts days per country and names the GPS-only trip automatically', () => {
  const days = J(path.join(pub, 'data', 'days.json'));
  const y = yr => days.days.filter(r => r[0].startsWith(yr));
  assert.ok(y('2024').some(r => r[1] === 'AU') && y('2024').some(r => r[1] === 'NZ')); // the move year has both
  const byLeave = Object.fromEntries(trips.map(t => [t.leave, t]));
  assert.equal(byLeave['2023-10-20'].autoName, 'Geelong');            // one country: the city with most days
  assert.equal(byLeave['2023-07-01'].autoName, 'Tokyo');
  const built = J(path.join(pub, 'data', 'trips.json')).find(t => t.leave === '2023-10-20');
  assert.equal(built.title, 'Geelong');                                 // tripNames.auto = "gps" in the example config
});

// ---------- flight register from booking emails (pipeline/import-flights.py + site/build.mjs) ----------
test('the flight register fills numbers, schedules, delays and codeshares, and never loads changed or cancelled rows', () => {
  const fl = J(path.join(pub, 'data', 'flights.json'));
  const by = no => fl.find(f => f[8] === no);
  const moving = fl.find(f => f[0].startsWith('2024-06-30'));
  assert.equal(moving[8], 'EX 410');                                   // GPS had no number
  assert.deepEqual([moving[12].b, moving[12].sd, moving[12].n], [190, '13:00', 'Moving day']);
  assert.deepEqual(by('EX 101')[12].al, ['PA 9101']);                   // same departure: a codeshare
  assert.ok(!fl.some(f => (f[12].al || []).includes('PA 9410')));       // another departure time: a rebooking, not a codeshare
  assert.equal(by('EX 501')[12].gl, 1);                                 // GPS 10h30 for an 8h30 schedule: marked
  assert.equal(by('EX 901')[12].dl, 120);                               // left two hours late
  assert.equal(by('EX 404')[12].b, 190);                                // an "unknown" row that GPS confirms
  for (const no of ['EX 400', 'EX 403', 'EX 777']) assert.ok(!by(no), no + ' should not be loaded'); // changed, cancelled, unconfirmed
  // Nothing from the emails themselves reaches the work folder or the site.
  for (const p of [path.join(work, 'flight-register.json'), path.join(pub, 'data', 'flights.json')]) {
    const s = fs.readFileSync(p, 'utf8');
    for (const w of ['bookings@example.com', 'Your Example Air booking', 'Economy']) assert.ok(!s.includes(w), w + ' in ' + p);
  }
});

test('flights in the emails but not in GPS are documented flights; the trip and its nights stay as they were', () => {
  const fl = J(path.join(pub, 'data', 'flights.json'));
  const day = fl.filter(f => f[0].startsWith('2024-02-06'));
  assert.deepEqual(day.map(f => [f[8], f[10], f[11], f[12].doc]), [['EX 305', 'AKL', 'WLG', 1], ['EX 306', 'WLG', 'AKL', 1]]);
  const t = J(path.join(pub, 'data', 'trips.json')).find(x => x.id === 'trip-2024-02-05');
  assert.deepEqual([t.flights, t.nights], [4, 3]);
  const page = fs.readFileSync(path.join(pub, 'trips', 'trip-2024-02-05', 'index.html'), 'utf8');
  assert.match(page, /EX 306 · 1h 05m scheduled · no GPS/);
  assert.match(page, /From the boarding pass/);
});

test('a round trip from the emails before the GPS data becomes a documented trip, nights from the flight dates', () => {
  const t = J(path.join(pub, 'data', 'trips.json')).find(x => x.id === 'flights-2022-11-10');
  assert.deepEqual([t.title, t.status, t.flights, t.nights, t.route], ['Sydney', 'documented', 2, 2, 'MEL–SYD–MEL']);
  const page = fs.readFileSync(path.join(pub, 'trips', 'flights-2022-11-10', 'index.html'), 'utf8');
  assert.match(page, /counted from the dates of your trips and booking emails, not GPS/);
  assert.match(page, /about 1h 29m, typical for the distance · no GPS/);
});

test('a night named in the flight corrections shows that name', () => {
  const page = fs.readFileSync(path.join(pub, 'trips', 'trip-2023-07-01', 'index.html'), 'utf8');
  assert.match(page, /Hotel near Shinjuku \(renamed\)/);
});

test('airline names by code come from the booking emails, never their senders or subjects', () => {
  const meta = J(path.join(pub, 'data', 'meta.json'));
  assert.equal(meta.airlines.EX, 'Example Air');
  assert.ok(!JSON.stringify(meta.airlines).includes('@'));
});
