// Flight journey statistics (site/src/flightstats.js): flight types, chart buckets, bars and columns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

createRequire(import.meta.url)('../site/src/flightstats.js');
const FS = globalThis.FlightStats;

// f = [start, end, km, fromMetro, toMetro, fromCC, toCC, auto, flightNo, coords, fromCode, toCode]
const F = (start, end, km, a, b, ca, cb) => [start, end, km, a, b, ca, cb, 0, '', null, a, b];
const flights = [
  F('2024-01-10T08:00:00+11:00', '2024-01-10T09:40:00+11:00', 700, 'MEL', 'SYD', 'AU', 'AU'),     // domestic, 1h40
  F('2024-01-14T18:00:00+11:00', '2024-01-14T19:35:00+11:00', 700, 'SYD', 'MEL', 'AU', 'AU'),     // domestic
  F('2024-03-02T10:00:00+11:00', '2024-03-02T15:00:00+13:00', 2600, 'MEL', 'WLG', 'AU', 'NZ'),    // international, 3h
  F('2024-03-20T10:00:00+11:00', '2024-03-20T17:30:00+08:00', 6050, 'MEL', 'SIN', 'AU', 'SG'),    // international, 10h30: long haul
  F('2025-06-01T09:00:00+08:00', '2025-06-01T20:00:00+10:00', 6050, 'SIN', 'MEL', 'SG', 'AU')];   // international, 9h: long haul

test('domestic and international add up to every flight; long haul is a subset', () => {
  const s = FS.compute(flights, '2024-01-01', '2025-12-31', {}, {});
  assert.equal(s.types.domestic + s.types.international, s.flights);
  assert.deepEqual(s.types, { domestic: 2, international: 3, longhaul: 2 });
  assert.ok(s.typeHours.longhaul <= s.typeHours.international + s.typeHours.domestic);
});

test('a typical time for the distance sits beside the gate-to-gate GPS time', () => {
  assert.equal(FS.typical(flights[3]).toFixed(2), (0.6 + 6050 / 800).toFixed(2));
  assert.equal(FS.hm(FS.hours(flights[0])), '1h 40m');
});

test('chart buckets: every year in the span, every month and weekday, with hours, km and the top route', () => {
  const y = FS.buckets(flights, '2024-01-01', '2025-12-31', 'year');
  assert.deepEqual(y.map(b => [b.name, b.flights]), [['2024', 4], ['2025', 1]]);
  const m = FS.buckets(flights, '2024-01-01', '2025-12-31', 'month');
  assert.equal(m.length, 12);
  assert.deepEqual([m[0].name, m[0].flights, m[0].km], ['January', 2, 1400]);
  assert.equal(m[1].flights, 0);  // an empty month is kept, with no flights
  const d = FS.buckets(flights, '2024-01-01', '2025-12-31', 'day');
  assert.equal(d.length, 7);
  assert.equal(d.reduce((t, b) => t + b.flights, 0), 5);
  const twice = FS.buckets(flights.concat([F('2024-01-20T08:00:00+11:00', '2024-01-20T09:40:00+11:00', 700, 'MEL', 'SYD', 'AU', 'AU')]), '2024-01-01', '2024-12-31', 'month');
  assert.equal(twice[0].top, 'MEL – SYD (2×)');
});

test('columns: an empty period has no bar, every bar carries its value and a tooltip', () => {
  const html = FS.columnsHtml([['J', 2, 'January\n2 flights'], ['F', 0, 'February\nNo flights']]);
  const cols = html.match(/<span class="fc( empty)?"[^]*?<em>/g);
  assert.equal(cols.length, 2);
  assert.match(cols[0], /<b class="fc-n">2<\/b><i /);
  assert.match(cols[1], /^<span class="fc empty"/);
  assert.doesNotMatch(cols[1], /<i /);
  assert.match(html, /data-tip="January\n2 flights" tabindex="0"/);
});

test('bars share one label column, cap at the given maximum and can carry a dashed marker', () => {
  const html = FS.barsHtml([['Domestic', 2, 'tip'], ['International', 3], ['Long haul', 2]], { max: 5, splitLast: true, line: 0.5 });
  assert.match(html, /^<ol class="fbars" style="--lw:[\d.]+em">/);
  assert.match(html, /<li class="sub"><span class="fb-l">Long haul/);
  assert.match(html, /width:60\.0%/);  // 3 of 5
  assert.equal((html.match(/class="fb-line" style="left:50\.0%"/g) || []).length, 3);
});

// f[12]: what the booking emails add (site/build.mjs, flight register).
test('a scheduled block time is the flight time; GPS is secondary and marked when it runs longer', () => {
  const f = ['2025-03-05T10:30:00+13:00', '2025-03-05T16:30:00+08:00', 8500, 'Wellington', 'Singapore', 'NZ', 'SG', 0, 'EX 901', null, 'WLG', 'SIN', { b: 600, sd: '08:30', dl: 120, gl: 1 }];
  assert.equal(FS.hm(FS.hours(f)), '10h 00m');
  assert.equal(FS.estimated(f), false);
  assert.equal(FS.durText(f), '10h 00m scheduled · GPS 11h 00m, with time on the ground');
  assert.equal(FS.delayText(f), 'scheduled 08:30, departed 10:30');
});

test('a documented flight with no schedule uses the typical time and shows no clock time when untimed', () => {
  const f = ['2022-11-10T12:00:00+11:00', '2022-11-10T13:33:00+11:00', 705, 'Melbourne', 'Sydney', 'AU', 'AU', 0, '', null, 'MEL', 'SYD', { doc: 1, nt: 1, air: 'Example Air' }];
  assert.equal(FS.hours(f).toFixed(3), (0.6 + 705 / 800).toFixed(3));
  assert.equal(FS.estimated(f), true);
  assert.equal(FS.timeOf(f), '');
  assert.equal(FS.label(f), 'Example Air');
  assert.match(FS.durText(f), /typical for the distance · no GPS$/);
});

test('a flight straight back within 8 hours is a visit, not a connection', () => {
  const day = [F('2024-05-06T07:00:00+10:00', '2024-05-06T08:30:00+10:00', 700, 'MEL', 'SYD', 'AU', 'AU'), F('2024-05-06T15:00:00+10:00', '2024-05-06T16:30:00+10:00', 700, 'SYD', 'MEL', 'AU', 'AU')];
  const s = FS.compute(day, '2024-01-01', '2024-12-31', {}, {});
  assert.equal(s.connections, 0);
  assert.deepEqual(s.airportList.map(r => r[0]).sort(), ['MEL', 'SYD']);
});

test('airlines come from the flight number, named from your emails; flights without one are "unknown"', () => {
  const fl = [F('2024-01-10T08:00:00+11:00', '2024-01-10T09:40:00+11:00', 700, 'MEL', 'SYD', 'AU', 'AU'), F('2024-01-14T18:00:00+11:00', '2024-01-14T19:35:00+11:00', 700, 'SYD', 'MEL', 'AU', 'AU'), F('2024-02-01T08:00:00+11:00', '2024-02-01T09:40:00+11:00', 700, 'MEL', 'SYD', 'AU', 'AU')];
  fl[0][8] = 'EX 101'; fl[1][8] = 'ZZ 9'; fl[2][12] = { air: 'Other Air' };
  const s = FS.compute(fl, '2024-01-01', '2024-12-31', {}, {}, { EX: 'Example Air' });
  assert.deepEqual(s.airlineList, [['Example Air', 1], ['Other Air', 1], ['ZZ', 1]]);
  assert.equal(FS.airline(F('2024-01-01T00:00:00Z', '2024-01-01T01:00:00Z', 1, 'A', 'B'), {}), '');
  assert.ok(s.airlineHours['Example Air'] > 1.5);
});

test('connections: the wait at each airport, with the schedule when GPS ran on past the landing', () => {
  const a = F('2024-05-06T07:00:00+10:00', '2024-05-06T08:30:00+10:00', 700, 'MEL', 'SYD', 'AU', 'AU');
  const b = F('2024-05-06T10:30:00+10:00', '2024-05-06T14:00:00+12:00', 2200, 'SYD', 'AKL', 'AU', 'NZ');
  let s = FS.compute([a, b], '2024-01-01', '2024-12-31', {}, {});
  assert.equal(s.connections, 1);
  assert.deepEqual(s.connAirportList, [['SYD', 1]]);
  assert.equal(s.layovers[0].min, 120);
  assert.equal(s.layoverMedian, 120);
  // GPS kept running through the connection: landing = departure + 90 scheduled minutes, so the wait is 2 h again.
  const a2 = a.slice(); a2[1] = '2024-05-06T14:00:00+12:00'; a2[12] = { b: 90, gl: 1 };
  s = FS.compute([a2, b], '2024-01-01', '2024-12-31', {}, {});
  assert.equal(s.layovers[0].min, 120);
  // An untimed leg: a connection, but no wait.
  const b2 = b.slice(); b2[12] = { doc: 1, nt: 1 };
  s = FS.compute([a, b2], '2024-01-01', '2024-12-31', {}, {});
  assert.equal(s.connections, 1); assert.equal(s.layovers.length, 0);
});

test('new airports: first time in all your flights, connections included, per period and per year', () => {
  const s = FS.compute(flights, '2025-01-01', '2025-12-31', {}, {});
  assert.deepEqual(s.newAirports, []); // SIN and MEL were first seen in 2024
  const all = FS.compute(flights, '2024-01-01', '2025-12-31', {}, {});
  assert.deepEqual(all.newAirports, ['MEL', 'SYD', 'WLG', 'SIN']);
  assert.equal(all.newRoutes, 5);
  const ys = FS.buckets(flights, '2024-01-01', '2025-12-31', 'year');
  assert.deepEqual(ys.map(y => y.newAirports.length), [4, 0]);
  assert.equal(all.firstSeen.airports.SIN, '2024-03-20');
});
