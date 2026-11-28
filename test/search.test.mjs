// The rule-based search parser (site/src/search.js) on a tiny hand-made index.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const TS = createRequire(import.meta.url)('../site/src/search.js');

const places = [ // [area, metro, region, country code, country, lat, lon]
  ['Shinjuku', 'Tokyo', 'Tokyo', 'JP', 'Japan', 35.69, 139.7],
  ['Wellington', 'Wellington', 'Wellington', 'NZ', 'New Zealand', -41.29, 174.77],
  ['Brooklyn', 'New York City', 'New York', 'US', 'United States', 40.65, -73.95],
];
const meta = { orgs: ['Example Co.', 'Personal'], orgWords: { example: 'Example Co.', personal: 'Personal' }, aliases: { welly: ['metro', 'Wellington'] } };
const idx = TS.createIndex({ meta, places, visits: [], named: [], trips: [], flights: [] });
const now = new Date('2025-06-15T12:00:00Z');
const f = q => Object.fromEntries(TS.parse(q, idx, now).filters.map(x => [x.type, x]));

test('category, place and month', () => {
  const r = f('dinner in Tokyo sep 2023');
  assert.equal(r.cat.cat, 'restaurant');
  assert.equal(r.place.value, 'Tokyo');
  assert.equal(r.date.from, '2023-09-01');
  assert.deepEqual(r.hours.h, [17, 23]);
});

test('Spanish query with accents and a relative date', () => {
  const r = f('dónde comimos en Japón el año pasado');
  assert.equal(r.place.value, 'Japan');
  assert.equal(r.date.from, '2024-01-01');
  assert.equal(r.date.to, '2024-12-31');
});

test('org words and aliases come from the config', () => {
  assert.equal(f('example meetings').org.org, 'Example Co.');
  assert.equal(f('welly cafes').place.value, 'Wellington');
  assert.equal(f('nyc hotels').place.value, 'New York City'); // built-in alias, place in the data
});

test('one typo in a place name still finds it', () => {
  assert.equal(f('hotels Wellingtn').place.value, 'Wellington');
});
