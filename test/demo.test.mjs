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
