'use strict';
/* Flight journey statistics: flights, airports, routes, distances and times, in the style of airline apps' yearly summaries.
   Pure functions over data/flights.json rows:
   f = [start, end, km, fromMetro, toMetro, fromCC, toCC, auto, flightNo, [lat,lon,lat,lon], fromCode, toCode, info]
   info (0 when absent) comes from your booking emails: b scheduled block minutes, sd scheduled departure "HH:MM",
   dl minutes late, gl GPS segment longer than the flight, al other numbers, air airline, doc no GPS, nt no time.
   A connection (arrival followed by a departure from the same airport within 8 hours, to somewhere else) is not a visit. */
(function (root) {
  var UNKNOWN_AIRLINE = 'Airline unknown', MI = 1.609344, EARTH_MI = 24901, CONN_MS = 8 * 3600e3, LONG_HAUL_H = 6;
  var WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WD_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function esc(x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // Flight times are gate to gate as GPS saw them: Google's flight segment starts when the plane starts moving
  // (taxi, sometimes boarding) and ends after taxi-in, so it runs longer than the time in the air and usually a bit
  // longer than the airline's schedule. typical() is a rough scheduled (block) time for the distance: 0.6 h + 800 km/h.
  // GPS start/end sometimes swallow a layover or miss the taxi; when the GPS time is far from typical, typical is used.
  // With a scheduled block time from your booking emails (info.b), that is the flight's time and GPS is secondary.
  // A documented flight (info.doc: in your emails, not in GPS) without a schedule uses the typical time.
  function estHours(f) { return 0.6 + f[2] / 800; }
  function typical(f) { return estHours(f); }
  function info(f) { return (f && f[12]) || {}; }
  function gpsHours(f) { return Math.max(0, (Date.parse(f[1]) - Date.parse(f[0])) / 3600e3); }
  function hours(f) { var x = info(f); if (x.b) return x.b / 60; var g = gpsHours(f), e = estHours(f); if (x.doc) return e; return g > e * 1.35 + 0.5 || g < e * 0.6 ? e : g; }
  function estimated(f) { var x = info(f); if (x.b) return false; if (x.doc) return true; return hours(f) !== gpsHours(f); }
  function scheduled(f) { return !!info(f).b; }
  function label(f) { return f[8] || info(f).air || ''; }
  function timeOf(f) { return info(f).nt ? '' : f[0].slice(11, 16); }
  // "scheduled 08:30, departed 10:30" when GPS left an hour or more after the schedule.
  function delayText(f) { var x = info(f); return x.dl && x.sd ? 'scheduled ' + x.sd + ', departed ' + f[0].slice(11, 16) : ''; }
  function gpsText(f) { var x = info(f); return x.doc ? 'no GPS' : 'GPS ' + hm(gpsHours(f)) + (x.gl ? ', with time on the ground' : ''); }
  // One line: the main time, then GPS as secondary.
  function durText(f) {
    var x = info(f);
    if (x.b) return hm(x.b / 60) + ' scheduled · ' + gpsText(f);
    if (x.doc) return 'about ' + hm(hours(f)) + ', typical for the distance · no GPS';
    return hm(hours(f)) + (estimated(f) ? ', typical for the distance (GPS was off)' : ' gate to gate by GPS');
  }
  function inc(o, k, n) { o[k] = (o[k] || 0) + (n || 1); }
  // Airline of a flight: the flight number's two-character code, named from your booking emails (names: code ->
  // name), else the airline name the register keeps for a flight with no number; '' when neither is known.
  function airlineCode(f) { var m = /^([A-Z0-9]{2}) ?\d/.exec(String(f[8] || '').toUpperCase()); return m ? m[1] : ''; }
  function airline(f, names) { var c = airlineCode(f); return c ? (names && names[c]) || c : info(f).air || ''; }
  // First date each airport (connections included) and each route appears in all your flights, for the "new" counts.
  function firsts(all) {
    var ap = {}, rt = {};
    all.forEach(function (f) {
      var d = f[0].slice(0, 10);
      [f[10], f[11]].forEach(function (c) { if (c && !(c in ap)) ap[c] = d; });
      if (f[10] && f[11] && !((f[10] + ' – ' + f[11]) in rt)) rt[f[10] + ' – ' + f[11]] = d;
    });
    return { airports: ap, routes: rt };
  }
  // Wait in minutes between an arrival and the next departure, or null when a time is unknown or the wait is under
  // 10 minutes (times that do not fit). When the GPS segment ran long (a connection or ground wait inside it), the
  // arrival is the departure plus the scheduled block time.
  function layover(f, nx) {
    var x = info(f), y = info(nx); if (x.nt || y.nt) return null;
    var arr = x.gl && x.b ? Date.parse(f[0]) + x.b * 60e3 : Date.parse(f[1]);
    var m = Math.round((Date.parse(nx[0]) - arr) / 60e3);
    return m >= 10 ? m : null;
  }
  function median(xs) { if (!xs.length) return 0; var v = xs.slice().sort(function (a, b) { return a - b; }), k = v.length >> 1; return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2; }
  function sorted(o) { return Object.keys(o).map(function (k) { return [k, o[k]]; }).sort(function (a, b) { return b[1] - a[1] || a[0].localeCompare(b[0]); }); }

  // from/to: YYYY-MM-DD bounds (inclusive). airports: code -> [city, cc, lat, lon]. countryNames: cc -> name.
  function compute(all, from, to, airports, countryNames, airlineNames) {
    var fl = all.filter(function (f) { var d = f[0].slice(0, 10); return d >= from && d <= to; });
    // types: domestic + international = all flights; longhaul (6 h or more) is a subset of all flights, mostly international.
    var s = { flights: fl.length, hours: 0, km: 0, types: { domestic: 0, international: 0, longhaul: 0 }, typeHours: { domestic: 0, international: 0, longhaul: 0 }, typeKm: { domestic: 0, international: 0, longhaul: 0 }, airports: {}, cities: {}, routes: {}, countries: {}, byYear: {}, byMonth: {}, byWeekday: {}, longest: null, shortest: null, longestKm: null, shortestKm: null, connections: 0,
      airlines: {}, airlineHours: {}, airlineKm: {}, connAirports: {}, layovers: [] };
    fl.forEach(function (f, i) {
      var h = hours(f), nx = fl[i + 1];
      s.hours += h; s.km += f[2];
      var ty = f[5] && f[6] && f[5] === f[6] ? 'domestic' : 'international';
      s.types[ty]++; s.typeHours[ty] += h; s.typeKm[ty] += f[2];
      if (h >= LONG_HAUL_H) { s.types.longhaul++; s.typeHours.longhaul += h; s.typeKm.longhaul += f[2]; }
      var a = f[10] || '', b = f[11] || '';
      if (a && b) inc(s.routes, a + ' – ' + b);
      var conn = nx && b && nx[10] === b && nx[11] !== a && Date.parse(nx[0]) - Date.parse(f[1]) < CONN_MS; // straight back: a visit
      var al = airline(f, airlineNames) || UNKNOWN_AIRLINE; inc(s.airlines, al); inc(s.airlineHours, al, h); inc(s.airlineKm, al, f[2]);
      if (conn) {
        s.connections++; inc(s.connAirports, b);
        var lm = layover(f, nx); if (lm != null) s.layovers.push({ ap: b, min: lm, from: a, to: nx[11] || '', day: nx[0].slice(0, 10) });
      }
      else if (b) { inc(s.airports, b); var ap = airports[b]; inc(s.cities, ap ? ap[0] + ', ' + ap[1] : f[4]); }
      var touched = {}; if (f[5]) touched[f[5]] = 1; if (f[6]) touched[f[6]] = 1;
      Object.keys(touched).forEach(function (c) { inc(s.countries, (countryNames && countryNames[c]) || c); });
      inc(s.byYear, f[0].slice(0, 4)); inc(s.byMonth, f[0].slice(0, 7));
      inc(s.byWeekday, WD[(new Date(f[0].slice(0, 10) + 'T12:00:00Z').getUTCDay() + 6) % 7]);
      // records: only flights between two different known airports, at least 100 km apart
      if (a && b && a !== b && f[2] >= 100) {
        if (!s.longest || h > hours(s.longest)) s.longest = f;
        if (!s.shortest || h < hours(s.shortest)) s.shortest = f;
        if (!s.longestKm || f[2] > s.longestKm[2]) s.longestKm = f;
        if (!s.shortestKm || f[2] < s.shortestKm[2]) s.shortestKm = f;
      }
    });
    s.miles = s.km / MI;
    s.earths = s.miles / EARTH_MI;
    s.avgMiles = fl.length ? s.miles / fl.length : 0;
    s.avgHours = fl.length ? s.hours / fl.length : 0;
    var fs1 = firsts(all), inP = function (d) { return d >= from && d <= to; };
    s.firstSeen = fs1;
    s.newAirports = Object.keys(fs1.airports).filter(function (c) { return inP(fs1.airports[c]); }).sort(function (x, y) { return fs1.airports[x].localeCompare(fs1.airports[y]) || x.localeCompare(y); });
    s.newRoutes = Object.keys(fs1.routes).filter(function (k) { return inP(fs1.routes[k]); }).length;
    s.layoverMedian = median(s.layovers.map(function (l) { return l.min; }));
    s.longestLayover = s.layovers.reduce(function (m, l) { return !m || l.min > m.min ? l : m; }, null);
    s.airlineList = sorted(s.airlines); s.connAirportList = sorted(s.connAirports);
    s.airportList = sorted(s.airports); s.cityList = sorted(s.cities); s.routeList = sorted(s.routes); s.countryList = sorted(s.countries);
    return s;
  }
  // Flights grouped for the Total flights chart. mode: 'year' (each year), 'month' (month of the year, all years
  // in the period together) or 'day' (weekday). Returns [{key, label, name, flights, hours, km, top, newAirports}] in
  // display order, empty buckets included (flights 0), top = the most frequent route "AAA – BBB" or '', newAirports =
  // codes of airports first seen in that bucket.
  function buckets(all, from, to, mode) {
    var fl = all.filter(function (f) { var d = f[0].slice(0, 10); return d >= from && d <= to; });
    var keyOf = mode === 'year' ? function (f) { return f[0].slice(0, 4); } : mode === 'month' ? function (f) { return +f[0].slice(5, 7) - 1; } : function (f) { return (new Date(f[0].slice(0, 10) + 'T12:00:00Z').getUTCDay() + 6) % 7; };
    var keys = mode === 'year' ? (function () { var o = {}; fl.forEach(function (f) { o[keyOf(f)] = 1; }); var ks = Object.keys(o).sort(); if (!ks.length) return []; var out = []; for (var y = +ks[0]; y <= +ks[ks.length - 1]; y++) out.push(String(y)); return out; })()
      : mode === 'month' ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [0, 1, 2, 3, 4, 5, 6];
    var acc = {}; keys.forEach(function (k) { acc[k] = { flights: 0, hours: 0, km: 0, routes: {}, fresh: [] }; });
    var fa = firsts(all).airports; Object.keys(fa).forEach(function (c) { var d = fa[c]; if (d < from || d > to) return; var a = acc[keyOf([d + 'T12:00:00'])]; if (a) a.fresh.push(c); });
    fl.forEach(function (f) { var a = acc[keyOf(f)]; if (!a) return; a.flights++; a.hours += hours(f); a.km += f[2]; if (f[10] && f[11]) inc(a.routes, f[10] + ' – ' + f[11]); });
    return keys.map(function (k) {
      var a = acc[k], top = sorted(a.routes)[0];
      return { key: k, label: mode === 'year' ? '’' + String(k).slice(2) : mode === 'month' ? MON[k].slice(0, 1) : WD[k].slice(0, 2),
        name: mode === 'year' ? String(k) : mode === 'month' ? MONTHS_LONG[k] : WD_LONG[k] + 's', flights: a.flights, hours: a.hours, km: a.km, top: top && top[1] > 1 ? top[0] + ' (' + top[1] + '×)' : '', newAirports: a.fresh };
    });
  }
  function hm(h) { var m = Math.round(h * 60); return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; }
  function monthLabel(k) { return MON[+k.slice(5, 7) - 1] + ' ’' + k.slice(2, 4); }

  // Dotted world map as an SVG string. dots = {step, cells:[[row,col]]}; marks = [[lat, lon, weight]].
  function worldSvg(dots, marks, opts) {
    opts = opts || {};
    var st = dots.step, top = 82, bottom = -58, w = 360 / st, h = (top - bottom) / st;
    var out = [];
    dots.cells.forEach(function (c) {
      var row = c[0], lat = row * st - 90 + st / 2; if (lat > top || lat < bottom) return;
      out.push('<circle cx="' + (c[1] + .5) + '" cy="' + ((top - lat) / st) + '" r=".32"/>');
    });
    var mk = (marks || []).map(function (m) {
      var x = (m[1] + 180) / st, y = (top - m[0]) / st, r = .38 + Math.min(.62, Math.sqrt(m[2] || 1) * .1);
      return '<circle class="ws-hit" cx="' + x.toFixed(2) + '" cy="' + y.toFixed(2) + '" r="' + r.toFixed(2) + '"' + (m[3] ? ' data-tip="' + esc(m[3]) + '" tabindex="0" aria-label="' + esc(m[3].replace(/\n/g, ' · ')) + '"' : '') + '/>';
    }).join('');
    // Crop to the longitudes the caller passes (the span of the airports), else the whole world.
    var vb = opts.crop ? [((opts.crop[0] + 180) / st), (top - 66) / st, (opts.crop[1] - opts.crop[0]) / st, (66 + 58) / st] : [0, 0, w, h];
    return '<svg class="worldsvg" viewBox="' + vb.join(' ') + '" role="img" aria-label="' + esc(opts.label || 'Map of visited airports') + '"><g class="ws-land">' + out.join('') + '</g><g>' + mk + '</g></svg>';
  }
  // Rounded horizontal bars: rows = [[label, value, tip]], fmt(value) optional, tip = tooltip text (lines split by \n).
  // All rows share one label column (--lw, the longest label), so the bars start and end aligned.
  // opts.max: the value of a full bar (default: the largest value). opts.line: a dashed marker at that fraction of the bar.
  // opts.splitLast: the last row is a subset of the others (set apart by a rule).
  function tipAttrs(tip) { return tip ? ' data-tip="' + esc(tip) + '" tabindex="0" aria-label="' + esc(tip.replace(/\n/g, ' · ')) + '"' : ''; }
  function barsHtml(rows, opts) {
    opts = opts || {};
    var max = opts.max || rows.reduce(function (m, r) { return Math.max(m, r[1]); }, 1);
    var lw = Math.min(16, Math.max(4, rows.reduce(function (m, r) { return Math.max(m, String(r[0]).replace(/<[^>]*>/g, '').length); }, 0)));
    return '<ol class="fbars' + (opts.compact ? ' compact' : '') + '" style="--lw:' + (lw * 0.62 + 0.4).toFixed(1) + 'em">' + rows.map(function (r, i) {
      return '<li' + (opts.splitLast && i === rows.length - 1 && rows.length > 1 ? ' class="sub"' : '') + tipAttrs(r[2]) + '><span class="fb-l">' + (opts.html ? r[0] : esc(r[0])) + '</span><span class="fb-t"><i style="width:' + (r[1] > 0 ? Math.max(3, Math.min(100, r[1] / max * 100)) : 0).toFixed(1) + '%"></i>' + (opts.line ? '<span class="fb-line" style="left:' + (opts.line * 100).toFixed(1) + '%"></span>' : '') + '</span><span class="fb-v">' + (opts.fmt ? opts.fmt(r[1]) : r[1]) + '</span></li>';
    }).join('') + '</ol>';
  }
  // Vertical rounded bars (Year / Month / Day): rows = [[label, value, tip]]. The value sits on top of each bar;
  // an empty period has no bar at all (a stub would read as a small value). The chart fills its container's height.
  function columnsHtml(rows) {
    var max = rows.reduce(function (m, r) { return Math.max(m, r[1]); }, 1);
    var nice = max <= 5 ? 5 : max <= 10 ? 10 : max <= 20 ? 20 : max <= 50 ? 50 : Math.ceil(max / 50) * 50;
    return '<div class="fcols" style="--n:' + rows.length + '"><span class="fc-axis"><b>' + nice + '</b><b>' + (nice / 2) + '</b><b>0</b></span>' + rows.map(function (r) {
      return '<span class="fc' + (r[1] ? '' : ' empty') + '"' + tipAttrs(r[2]) + '><span class="fc-bar">' + (r[1] ? '<b class="fc-n">' + r[1] + '</b><i style="height:' + (r[1] / nice * 100).toFixed(1) + '%"></i>' : '') + '</span><em>' + esc(r[0]) + '</em></span>';
    }).join('') + '</div>';
  }
  root.FlightStats = { esc: esc, compute: compute, buckets: buckets, typical: typical, tipAttrs: tipAttrs, hours: hours, estimated: estimated, hm: hm,
    gpsHours: gpsHours, airline: airline, airlineCode: airlineCode, firsts: firsts, layover: layover, median: median, UNKNOWN_AIRLINE: UNKNOWN_AIRLINE, scheduled: scheduled, label: label, timeOf: timeOf, delayText: delayText, gpsText: gpsText, durText: durText, info: info, worldSvg: worldSvg, barsHtml: barsHtml, columnsHtml: columnsHtml, monthLabel: monthLabel, WD: WD, MI: MI, EARTH_MI: EARTH_MI, LONG_HAUL_H: LONG_HAUL_H };
})(typeof window !== 'undefined' ? window : globalThis);
