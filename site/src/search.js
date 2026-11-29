'use strict';
/* trips search — client-side index, accent/typo-tolerant matching and a rule-based
   Spanish/English query parser. No external services. Loaded before app.js on Search, Journal and Trips;
   also runs under Node for tests (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TripsSearch = factory();
})(this, function () {
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ---------- text ----------
  function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function words(s) { var n = norm(s); return n ? n.split(' ') : []; }
  // Levenshtein with early exit above 1 (all we ever need).
  function lev1(a, b) {
    if (a === b) return 0;
    var la = a.length, lb = b.length; if (Math.abs(la - lb) > 1) return 2;
    var i = 0; while (i < la && i < lb && a[i] === b[i]) i++;
    if (la === lb) return a.slice(i + 1) === b.slice(i + 1) ? 1 : (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2) ? 1 : 2);
    return la > lb ? (a.slice(i + 1) === b.slice(i) ? 1 : 2) : (a.slice(i) === b.slice(i + 1) ? 1 : 2);
  }
  // Query word q matches text word t: prefix, or (q has 5+ letters) one edit away from t or from t's prefix.
  function wordMatch(q, t) {
    if (t.lastIndexOf(q, 0) === 0) return true;
    if (q.length < 5 || /^\d+$/.test(q)) return false;
    if (lev1(q, t) <= 1) return true;
    for (var L = q.length - 1; L <= q.length + 1; L++) if (L < t.length && lev1(q, t.slice(0, L)) <= 1) return true;
    return false;
  }
  function textMatches(q, text) { var ws = words(text); for (var i = 0; i < ws.length; i++) if (wordMatch(q, ws[i])) return true; return false; }
  function escH(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // Escape and wrap matched words in <mark>.
  function highlight(text, kws) {
    text = String(text == null ? '' : text);
    if (!kws || !kws.length) return escH(text);
    var out = '', last = 0, re = /[A-Za-z0-9À-ɏ]+/g, m;
    while ((m = re.exec(text))) {
      var w = norm(m[0]), hit = false;
      for (var i = 0; i < kws.length && !hit; i++) hit = wordMatch(kws[i], w);
      if (hit) { out += escH(text.slice(last, m.index)) + '<mark>' + escH(m[0]) + '</mark>'; last = m.index + m[0].length; }
    }
    return out + escH(text.slice(last));
  }

  // ---------- dates ----------
  function offMin(off) { var m = /([+-])(\d\d):(\d\d)/.exec(off || ''); return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0; }
  function localDay(ms, off) { return new Date(ms + offMin(off) * 60000).toISOString().slice(0, 10); }
  function localHour(ms, off) { return new Date(ms + offMin(off) * 60000).getUTCHours(); }
  function addDays(d, n) { var x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function monthEnd(y, m) { return y + '-' + pad(m) + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate()); }
  function fmtDay(d) { var x = new Date(d + 'T12:00:00Z'); return MON[x.getUTCMonth()] + ' ' + x.getUTCDate() + ', ' + x.getUTCFullYear(); }
  function fmtRange(a, b) {
    if (a === b) return fmtDay(a);
    var x = new Date(a + 'T12:00:00Z'), y = new Date(b + 'T12:00:00Z');
    if (a.slice(0, 4) !== b.slice(0, 4)) return fmtDay(a) + ' – ' + fmtDay(b);
    if (a.slice(0, 7) !== b.slice(0, 7)) return MON[x.getUTCMonth()] + ' ' + x.getUTCDate() + ' – ' + MON[y.getUTCMonth()] + ' ' + y.getUTCDate() + ', ' + y.getUTCFullYear();
    return MON[x.getUTCMonth()] + ' ' + x.getUTCDate() + '–' + y.getUTCDate() + ', ' + y.getUTCFullYear();
  }
  var MONTHS = {}; // full names (safe alone) -> 1..12
  [['enero', 'january'], ['febrero', 'february'], ['marzo', 'march'], ['abril', 'april'], ['mayo'], ['junio', 'june'], ['julio', 'july'], ['agosto', 'august'], ['septiembre', 'setiembre', 'september'], ['octubre', 'october'], ['noviembre', 'november'], ['diciembre', 'december']]
    .forEach(function (ns, i) { ns.forEach(function (n) { MONTHS[n] = i + 1; }); });
  var MON_ABBR = { ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, sep: 9, sept: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12 };
  function monthOf(w, allowAbbr) { return MONTHS[w] || (allowAbbr ? MON_ABBR[w] : 0) || 0; }
  function year2(s) { var n = +s; return s.length === 2 ? 2000 + n : n; }
  function okYear(y) { return y >= 2010 && y <= 2035; }
  function monthFilter(y, m) { return { from: y + '-' + pad(m) + '-01', to: monthEnd(y, m), label: MON[m - 1] + ' ' + y }; }

  // ---------- vocabularies ----------
  var CAT_LABEL = { lodging: 'Hotels', restaurant: 'Restaurants', cafe: 'Cafés', bar: 'Bars', meeting: 'Meetings', shopping: 'Shopping', office: 'Offices', venue: 'Venues', education: 'Education', attraction: 'Attractions', government: 'Government', services: 'Services', airport: 'Airports', transport: 'Transport', health: 'Health', residence: 'Residences', address: 'Addresses', other: 'Other', home: 'Home' };
  var MEALS = { dinner: { cat: 'restaurant', h: [17, 23] }, lunch: { cat: 'restaurant', h: [11, 16] }, breakfast: { cat: 'restaurant', h: [5, 10] } };
  var MEAL_WORDS = { cena: 'dinner', cenas: 'dinner', cenar: 'dinner', cenamos: 'dinner', cene: 'dinner', dinner: 'dinner', dinners: 'dinner', supper: 'dinner',
    almuerzo: 'lunch', almuerzos: 'lunch', almorzar: 'lunch', almorzamos: 'lunch', almorce: 'lunch', lunch: 'lunch', lunches: 'lunch',
    desayuno: 'breakfast', desayunos: 'breakfast', desayunar: 'breakfast', desayunamos: 'breakfast', desayune: 'breakfast', breakfast: 'breakfast', brunch: 'breakfast' };
  var CAT_WORDS = {};
  [['lodging', 'hotel hoteles hotels alojamiento alojamientos dormimos dormi dormir hospedaje hospedamos lodging stayed motel airbnb'],
    ['meeting', 'reunion reuniones meeting meetings junta juntas'],
    ['airport', 'aeropuerto aeropuertos airport airports'],
    ['cafe', 'cafe cafes cafeteria cafeterias coffee'],
    ['bar', 'bar bares bars pub pubs tragos drinks'],
    ['attraction', 'museo museos museum museums atraccion atracciones attraction attractions sightseeing'],
    ['office', 'oficina oficinas office offices'],
    ['restaurant', 'restaurante restaurantes restaurant restaurants comimos comer comida comidas eat ate food'],
    ['shopping', 'shopping compras tienda tiendas shop shops store stores mall'],
    ['education', 'universidad universidades university school escuela colegio'],
    ['health', 'hospital clinica medico doctor clinic'],
    ['venue', 'estadio stadium concierto concert evento eventos venue venues teatro theater'],
    ['government', 'embajada consulado embassy consulate']].forEach(function (r) { r[1].split(' ').forEach(function (w) { CAT_WORDS[w] = r[0]; }); });
  // Org words (meta.orgWords, from the config's "orgs") set at createIndex: lower-case word -> org name.
  var ORGS = {};
  var STOP = {};
  ('donde adonde fuimos fui fue fueron estuve estuvimos estuvo estaba en por a al el la los las lo de del que cuando como y o con un una unos unas mi mis nos me para hicimos hice ' +
    'visitamos visite vi vimos ir ese esa eso esos esas este esta estos estas ahi alli algun alguna cual cuales quien hubo hay durante entre sobre se ' +
    'the where did we i go went going to in at on of for a an what when was were have had has my our us me which who during around from with is are been do does any some show find list all').split(' ').forEach(function (w) { STOP[w] = 1; });
  // Place aliases: normalized phrase -> [level, display value]. Built-in ones are generic; the config's
  // "placeAliases" (meta.aliases) add to them at createIndex. An alias counts only if the place is in the data.
  var BASE_ALIAS = {
    'ny': ['metro', 'New York City'], 'nyc': ['metro', 'New York City'], 'nueva york': ['metro', 'New York City'], 'new york': ['metro', 'New York City'], 'manhattan': ['metro', 'New York City'],
    'sf': ['metro', 'San Francisco'], 'washington dc': ['region', 'District of Columbia'], 'dc': ['region', 'District of Columbia'],
    'eeuu': ['country', 'United States'], 'ee uu': ['country', 'United States'], 'usa': ['country', 'United States'], 'us': ['country', 'United States'], 'estados unidos': ['country', 'United States'], 'united states': ['country', 'United States'],
    'uk': ['country', 'United Kingdom'], 'reino unido': ['country', 'United Kingdom'], 'inglaterra': ['country', 'United Kingdom'],
    'espana': ['country', 'Spain'], 'mexico': ['country', 'Mexico'], 'canada': ['country', 'Canada'], 'brasil': ['country', 'Brazil'], 'alemania': ['country', 'Germany'], 'francia': ['country', 'France'],
    'italia': ['country', 'Italy'], 'japon': ['country', 'Japan'], 'nueva zelanda': ['country', 'New Zealand'], 'suiza': ['country', 'Switzerland'], 'paises bajos': ['country', 'Netherlands'], 'holanda': ['country', 'Netherlands']
  };
  var ALIAS = BASE_ALIAS;
  var LEVEL_COL = { area: 0, metro: 1, region: 2, country: 4 };
  var LEVEL_RANK = { metro: 0, country: 1, region: 2, area: 3 };

  // ---------- index ----------
  // data: { meta, places, visits, named, trips, flights }
  function createIndex(data) {
    var places = data.places || [], visits = data.visits || [], named = data.named || [], trips = data.trips || [], flights = data.flights || [];
    var meta = data.meta || {};
    ALIAS = Object.assign({}, BASE_ALIAS, meta.aliases || {});
    ORGS = Object.assign({}, meta.orgWords || {});
    // place dictionary: normalized name -> {level, value, code}
    var dict = {};
    function put(key, level, value, code) {
      if (!key || key.length < 3 && !ALIAS[key]) return;
      var cur = dict[key];
      if (!cur || LEVEL_RANK[level] < LEVEL_RANK[cur.level]) dict[key] = { level: level, value: value, code: code };
    }
    places.forEach(function (p) {
      put(norm(p[1]), 'metro', p[1], p[3]); put(norm(p[4]), 'country', p[4], p[3]);
      if (p[2]) { put(norm(p[2]), 'region', p[2], p[3]); put(norm(p[2]).replace(/ (province|department|f d|d c)$/, ''), 'region', p[2], p[3]); }
      put(norm(p[0]), 'area', p[0], p[3]);
    });
    var codeOf = {}; places.forEach(function (p) { codeOf[p[4]] = p[3]; });
    Object.keys(ALIAS).forEach(function (k) { var a = ALIAS[k]; var known = places.some(function (p) { return p[LEVEL_COL[a[0]]] === a[1]; }); if (known) dict[k] = { level: a[0], value: a[1], code: codeOf[a[1]] || '', alias: true }; });
    var dictWords = {}; Object.keys(dict).forEach(function (k) { if (k.indexOf(' ') < 0 && k.length >= 5) dictWords[k] = 1; });
    // named vocabulary: word -> list of named indices
    var vocab = {};
    named.forEach(function (n, i) { words(n[0]).forEach(function (w) { (vocab[w] = vocab[w] || []).push(i); }); });
    // trips sorted by leave; visit day -> trips covering it (inclusive)
    var tripsByLeave = trips.slice().sort(function (a, b) { return a.leave < b.leave ? -1 : 1; });
    function tripsOn(day) { var out = []; for (var i = 0; i < tripsByLeave.length; i++) { var t = tripsByLeave[i]; if (t.leave > day) break; if (t.back >= day) out.push(t); } return out; }
    // per-visit day/hour and trip; trip -> named places visited
    var vday = new Array(visits.length), vhour = new Array(visits.length), tripNamed = {};
    var dayTrips = {};
    visits.forEach(function (v, i) {
      var d = localDay(v[0], v[5]); vday[i] = d; vhour[i] = localHour(v[0], v[5]);
      var ts = dayTrips[d] || (dayTrips[d] = tripsOn(d));
      if (v[6] != null && v[6] >= 0) ts.forEach(function (t) { var s = tripNamed[t.id] || (tripNamed[t.id] = {}); s[v[6]] = 1; });
    });
    var tripText = {};
    trips.forEach(function (t) {
      var ns = Object.keys(tripNamed[t.id] || {}).map(function (k) { return named[+k] ? named[+k][0] : ''; });
      tripText[t.id] = norm([t.title, t.purpose, t.org, (t.countries || []).join(' '), (t.areas || []).join(' '), ns.join(' '), t.text || ''].join(' '));
    });
    return { meta: data.meta || {}, places: places, visits: visits, named: named, trips: trips, flights: flights, dict: dict, dictWords: dictWords, vocab: vocab,
      vday: vday, vhour: vhour, dayTrips: dayTrips, tripsOn: function (d) { return dayTrips[d] || (dayTrips[d] = tripsOn(d)); }, tripNamed: tripNamed, tripText: tripText,
      tripsByLeave: tripsByLeave };
  }

  // ---------- parser ----------
  function todayStr(now) { var d = now || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  // Returns { filters: [{key, type, label, ...}], keywords: [normalized words] }
  function parse(q, idx, now) {
    var today = typeof now === 'string' ? now : todayStr(now);
    var raw = String(q || '').replace(/(\d)\s*['’]\s*(\d)/g, '$1$2'); // sep'25 -> sep25
    var origToks = raw.split(/[\s,;¿?¡!.]+/).filter(Boolean);
    var toks = [], orig = [];
    origToks.forEach(function (o) { words(o).forEach(function (w) { toks.push(w); orig.push(o); }); });
    var f = { cat: null, hours: null, date: null, places: [], org: null }, kws = [], labels = {};
    function setDate(d) { if (!f.date) f.date = d; }
    var i = 0;
    while (i < toks.length) {
      var w = toks[i], n1 = toks[i + 1], n2 = toks[i + 2], n3 = toks[i + 3], m, used = 0;
      // --- dates ---
      if (/^\d{4}$/.test(w) && /^\d{1,2}$/.test(n1 || '') && /^\d{1,2}$/.test(n2 || '') && okYear(+w) && +n1 >= 1 && +n1 <= 12 && orig[i] === orig[i + 2]) { var dd = w + '-' + pad(+n1) + '-' + pad(+n2); setDate({ from: dd, to: dd, label: fmtDay(dd) }); used = 3; }
      else if (/^\d{4}$/.test(w) && /^\d{1,2}$/.test(n1 || '') && okYear(+w) && +n1 >= 1 && +n1 <= 12 && orig[i] === orig[i + 1]) { setDate(monthFilter(+w, +n1)); used = 2; }
      else if (/^\d{1,2}$/.test(w) && /^\d{4}$/.test(n1 || '') && orig[i] === orig[i + 1] && +w >= 1 && +w <= 12 && okYear(+n1)) { setDate(monthFilter(+n1, +w)); used = 2; } // 09/2025
      else if ((m = /^([a-z]+)(\d{2}|\d{4})$/.exec(w)) && monthOf(m[1], true) && okYear(year2(m[2]))) { setDate(monthFilter(year2(m[2]), monthOf(m[1], true))); used = 1; } // sep25
      else if (/^\d{1,2}$/.test(w) && +w >= 1 && +w <= 31 && n1 === 'de' && monthOf(n2 || '', true) && (n3 === 'de' ? /^\d{4}$/.test(toks[i + 4] || '') : /^\d{4}$/.test(n3 || ''))) { var yy = +(n3 === 'de' ? toks[i + 4] : n3), d1 = yy + '-' + pad(monthOf(n2, true)) + '-' + pad(+w); setDate({ from: d1, to: d1, label: fmtDay(d1) }); used = n3 === 'de' ? 5 : 4; } // 14 de septiembre de 2025
      else if (/^\d{1,2}$/.test(w) && +w >= 1 && +w <= 31 && monthOf(n1 || '', true) && /^\d{4}$/.test(n2 || '')) { var d2 = n2 + '-' + pad(monthOf(n1, true)) + '-' + pad(+w); setDate({ from: d2, to: d2, label: fmtDay(d2) }); used = 3; } // 14 sep 2025
      else if (monthOf(w, true) && /^\d{1,2}$/.test(n1 || '') && /^\d{4}$/.test(n2 || '') && +n1 <= 31) { var d3 = n2 + '-' + pad(monthOf(w, true)) + '-' + pad(+n1); setDate({ from: d3, to: d3, label: fmtDay(d3) }); used = 3; } // sep 14 2025
      else if (monthOf(w, true) && (n1 === 'de' || n1 === 'of') && /^(\d{2}|\d{4})$/.test(n2 || '') && okYear(year2(n2))) { setDate(monthFilter(year2(n2), monthOf(w, true))); used = 3; } // septiembre de 2025
      else if (monthOf(w, true) && /^(\d{2}|\d{4})$/.test(n1 || '') && okYear(year2(n1))) { setDate(monthFilter(year2(n1), monthOf(w, true))); used = 2; } // sep 2025
      else if (monthOf(w, false)) { var mm = monthOf(w, false), y0 = +today.slice(0, 4); if (y0 + '-' + pad(mm) > today.slice(0, 7)) y0--; setDate(monthFilter(y0, mm)); used = 1; } // bare month: most recent
      else if (/^\d{4}$/.test(w) && okYear(+w)) { setDate({ from: w + '-01-01', to: w + '-12-31', label: w }); used = 1; }
      else if ((w === 'semana' && (n1 === 'pasada' || n1 === 'anterior')) || (w === 'last' && n1 === 'week')) { var dow = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7, mon = addDays(today, -dow - 7); setDate({ from: mon, to: addDays(mon, 6), label: 'Last week' }); used = 2; }
      else if ((w === 'esta' && n1 === 'semana') || (w === 'this' && n1 === 'week')) { var dw = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7; setDate({ from: addDays(today, -dw), to: today, label: 'This week' }); used = 2; }
      else if ((w === 'mes' && (n1 === 'pasado' || n1 === 'anterior')) || (w === 'last' && n1 === 'month')) { var y1 = +today.slice(0, 4), m1 = +today.slice(5, 7) - 1; if (!m1) { m1 = 12; y1--; } var mf = monthFilter(y1, m1); mf.label = 'Last month'; setDate(mf); used = 2; }
      else if ((w === 'este' && n1 === 'mes') || (w === 'this' && n1 === 'month')) { setDate({ from: today.slice(0, 8) + '01', to: today, label: 'This month' }); used = 2; }
      else if ((w === 'este' && (n1 === 'ano' || n1 === 'anio')) || (w === 'this' && n1 === 'year')) { setDate({ from: today.slice(0, 4) + '-01-01', to: today, label: 'This year' }); used = 2; }
      else if (((w === 'ano' || w === 'anio') && (n1 === 'pasado' || n1 === 'anterior')) || (w === 'last' && n1 === 'year')) { var py = +today.slice(0, 4) - 1; setDate({ from: py + '-01-01', to: py + '-12-31', label: 'Last year' }); used = 2; }
      else if (w === 'ayer' || w === 'yesterday') { var yd = addDays(today, -1); setDate({ from: yd, to: yd, label: 'Yesterday' }); used = 1; }
      else if (w === 'anteayer') { var ay = addDays(today, -2); setDate({ from: ay, to: ay, label: 'Day before yesterday' }); used = 1; }
      else if (w === 'hoy' || w === 'today') { setDate({ from: today, to: today, label: 'Today' }); used = 1; }
      else if (((w === 'ultimo' || w === 'last') && (n1 === 'viaje' || n1 === 'trip')) || (w === 'viaje' && n1 === 'pasado')) {
        var lt = idx ? idx.tripsByLeave.filter(function (t) { return t.leave <= today; }).pop() : null;
        if (lt) setDate({ from: lt.leave, to: lt.back, label: 'Last trip · ' + lt.title, trip: lt.id });
        used = 2;
      }
      if (used) { i += used; continue; }
      // --- meals and categories ---
      var meal = MEAL_WORDS[w];
      if (!meal && w.length >= 6) Object.keys(MEAL_WORDS).some(function (k) { if (k.length >= 6 && lev1(w, k) <= 1) { meal = MEAL_WORDS[k]; return true; } });
      if (meal) { if (!f.cat) f.cat = MEALS[meal].cat; if (!f.hours) { f.hours = MEALS[meal].h; labels.hours = meal; } i++; continue; }
      var cat = CAT_WORDS[w];
      if (!cat && w.length >= 6) Object.keys(CAT_WORDS).some(function (k) { if (k.length >= 6 && lev1(w, k) <= 1) { cat = CAT_WORDS[k]; return true; } });
      if (cat) { if (!f.cat) f.cat = cat; i++; continue; }
      if (ORGS[w]) { f.org = ORGS[w]; i++; continue; }
      // --- places: longest n-gram first; "LA" in capitals is Los Angeles ---
      if (orig[i] === 'LA' && w === 'la') { if (idx && idx.dict['los angeles']) addPlace(idx.dict['los angeles']); i++; continue; }
      if (idx) {
        var hit = null, len = 0;
        for (var L = Math.min(5, toks.length - i); L >= 1 && !hit; L--) { var ph = toks.slice(i, i + L).join(' '); if (idx.dict[ph] && !(L === 1 && STOP[ph] && !ALIAS[ph])) { hit = idx.dict[ph]; len = L; } }
        if (!hit && w.length >= 5 && !STOP[w] && !idx.vocab[w]) {
          var cands = Object.keys(idx.dictWords).filter(function (k) { return lev1(w, k) <= 1; });
          // a near-miss of a place name ("Wellingtn") is that place, unless the word starts a named place ("Harb" -> Harbour Café)
          var vocabHit = Object.keys(idx.vocab).some(function (k) { return k.lastIndexOf(w, 0) === 0; });
          if (cands.length && !vocabHit) { hit = idx.dict[cands[0]]; len = 1; }
        }
        if (hit) { addPlace(hit); i += len; continue; }
      }
      if (STOP[w]) { i++; continue; }
      if (kws.indexOf(w) < 0) kws.push(w);
      i++;
    }
    function addPlace(p) { if (!f.places.some(function (x) { return x.level === p.level && x.value === p.value; })) f.places.push(p); }
    var filters = [];
    if (f.cat) filters.push({ key: 'cat', type: 'cat', cat: f.cat, label: CAT_LABEL[f.cat] || f.cat });
    f.places.forEach(function (p) { filters.push({ key: 'place:' + norm(p.value), type: 'place', level: p.level, value: p.value, code: p.code, label: p.value }); });
    if (f.date) filters.push({ key: 'date', type: 'date', from: f.date.from, to: f.date.to, trip: f.date.trip, label: f.date.label });
    if (f.hours) filters.push({ key: 'hours', type: 'hours', h: f.hours, label: f.hours[0] + '–' + f.hours[1] + ' h' });
    if (f.org) filters.push({ key: 'org', type: 'org', org: f.org, label: f.org });
    kws.forEach(function (k) { filters.push({ key: 'kw:' + k, type: 'kw', word: k, label: '“' + k + '”' }); });
    return { filters: filters, keywords: kws };
  }

  // ---------- run ----------
  // filters: list as returned by parse() (already minus excluded ones), possibly plus panel filters of the same shapes.
  // opts.namedOnly: only visits with a named place (Search page). opts.minMinutes: drop shorter stops.
  function compile(filters) {
    // Different filters AND together; places in the same group (one query, or one panel field) OR together.
    var c = { cats: [], hours: null, from: null, to: null, places: [], placeGroups: {}, orgs: [], kws: [] };
    filters.forEach(function (x) {
      if (x.type === 'cat') c.cats.push(x.cat);
      else if (x.type === 'hours') c.hours = x.h;
      else if (x.type === 'date') { c.from = c.from && c.from > x.from ? c.from : x.from; c.to = c.to && c.to < x.to ? c.to : x.to; }
      else if (x.type === 'place') { c.places.push(x); var g = x.group || 'q'; (c.placeGroups[g] = c.placeGroups[g] || []).push(x); }
      else if (x.type === 'org') c.orgs.push(x.org);
      else if (x.type === 'kw') c.kws.push(x.word);
    });
    return c;
  }
  function placeHit(pl, p) { return pl && pl[LEVEL_COL[p.level]] === p.value; }
  function inHours(h, r) { return r[0] <= r[1] ? h >= r[0] && h <= r[1] : h >= r[0] || h <= r[1]; }
  function run(idx, filters, opts) {
    opts = opts || {};
    var c = compile(filters), visits = idx.visits, named = idx.named, places = idx.places;
    var minMs = (opts.minMinutes == null ? 0 : opts.minMinutes) * 60000;
    // keyword -> set of named indices whose name matches
    var kwNamed = c.kws.map(function (k) { var s = {}; Object.keys(idx.vocab).forEach(function (w) { if (wordMatch(k, w)) idx.vocab[w].forEach(function (i) { s[i] = 1; }); }); return s; });
    var placeKwCache = {};
    function placeKw(pi, k) { var key = pi + '|' + k; if (placeKwCache[key] == null) { var pl = places[pi]; placeKwCache[key] = !!pl && textMatches(k, pl[0] + ' ' + pl[1] + ' ' + pl[2] + ' ' + pl[4]); } return placeKwCache[key]; }
    var structural = c.cats.length || c.hours || c.from || c.places.length || c.orgs.length;
    var days = {}, dayList = [], count = 0, catDays = {};
    if (structural || c.kws.length) {
      for (var i = 0; i < visits.length; i++) {
        var v = visits[i], ni = v[6] != null && v[6] >= 0 ? v[6] : -1, day = idx.vday[i];
        if (opts.namedOnly && ni < 0) continue;
        if (v[1] - v[0] < minMs) continue;
        if (c.from && (day < c.from || day > c.to)) continue;
        if (c.cats.length && (ni < 0 || !c.cats.every(function (x) { return x === named[ni][1]; }))) continue;
        if (opts.skipHome && ni >= 0 && named[ni][1] === 'home' && c.cats.indexOf('home') < 0) continue;
        if (c.hours && !inHours(idx.vhour[i], c.hours)) continue;
        if (c.places.length && !groupsHit(c, function (p) { return placeHit(places[v[4]], p); })) continue;
        if (c.orgs.length && !orgHit(idx.tripsOn(day), c.orgs)) continue;
        catDays[day] = 1; // a stop of the asked type/time/place on this day (trips need one; keywords are checked on the trip itself)
        var ok = true;
        for (var k = 0; k < c.kws.length && ok; k++) ok = (ni >= 0 && kwNamed[k][ni]) || (!opts.namedOnly && placeKw(v[4], c.kws[k]));
        if (!ok) continue;
        if (!days[day]) { days[day] = []; dayList.push(day); }
        days[day].push(i); count++;
      }
    }
    dayList.sort().reverse();
    // trips
    var tripRes = [];
    var needStop = c.cats.length || c.hours;
    if (c.kws.length || c.places.length || c.from || c.orgs.length || needStop) {
      var stopDays = Object.keys(catDays);
      tripRes = idx.trips.filter(function (t) {
        if (needStop && !stopDays.some(function (d) { return d >= t.leave && d <= t.back; })) return false;
        if (c.from && (t.back < c.from || t.leave > c.to)) return false;
        if (c.orgs.length && !orgHit([t], c.orgs)) return false;
        if (c.places.length && !groupsHit(c, function (p) { return (p.level === 'country' ? (t.countries || []).indexOf(p.value) >= 0 : (t.areas || []).indexOf(p.value) >= 0) || tripVisitsPlace(idx, t, [p]); })) return false;
        var words = idx.tripText[t.id].split(' ');
        return c.kws.every(function (k) { return words.some(function (w) { return wordMatch(k, w); }); });
      });
    }
    // flights
    var flRes = [];
    var catOk = !c.cats.length || c.cats.indexOf('airport') >= 0;
    if (catOk && !c.hours && (c.kws.length || c.places.length || c.from)) {
      flRes = idx.flights.filter(function (f) {
        var day = f[0].slice(0, 10);
        if (c.from && (day < c.from || day > c.to)) return false;
        if (c.orgs.length && !orgHit(idx.tripsOn(day), c.orgs)) return false;
        if (c.places.length && !groupsHit(c, function (p) { return p.level === 'country' ? (f[5] === p.code || f[6] === p.code) : (f[3] === p.value || f[4] === p.value); })) return false;
        var x = f[12] || {}, nos = [f[8] || ''].concat(x.al || []);
        var txt = norm(f[3] + ' ' + f[4] + ' ' + (f[10] || '') + ' ' + (f[11] || '') + ' ' + (x.air || '') + ' ' + nos.join(' ') + ' ' + nos.map(function (n) { return n.replace(/\s+/g, ''); }).join(' ')).split(' ');
        return c.kws.every(function (k) { return txt.some(function (w) { return wordMatch(k, w); }); });
      }).reverse();
    }
    return { days: days, dayList: dayList, visits: count, trips: tripRes, flights: flRes, compiled: c };
  }
  // Calendar stops (data/calendar.json) as extra visits marked v[7] = 1, with their own named rows ([name, category, 'h', title]).
  // Returns new arrays; the originals are left alone so the Map page and statistics never count planned events.
  function withCalendar(visits, named, cal) {
    if (!cal || !cal.length) return { visits: visits, named: named };
    var vs = visits.slice(), ns = named.slice();
    cal.forEach(function (c) { vs.push([c[0], c[1], c[7], c[8], c[6], c[2], ns.length, 1]); ns.push([c[3], c[5], 'h', c[4]]); });
    return { visits: vs, named: ns };
  }
  function groupsHit(c, test) { return Object.keys(c.placeGroups).every(function (g) { return c.placeGroups[g].some(test); }); }
  function orgHit(ts, orgs) { return orgs.every(function (o) { return ts.some(function (t) { return (t.org || '').indexOf(o) >= 0; }); }); }
  function tripVisitsPlace(idx, t, ps) {
    for (var i = 0; i < idx.visits.length; i++) {
      var d = idx.vday[i]; if (d < t.leave || d > t.back) continue;
      var pl = idx.places[idx.visits[i][4]];
      if (ps.some(function (p) { return placeHit(pl, p); })) return true;
    }
    return false;
  }

  return { withCalendar: withCalendar, norm: norm, words: words, lev1: lev1, wordMatch: wordMatch, textMatches: textMatches, highlight: highlight, createIndex: createIndex, parse: parse, run: run, compile: compile,
    localDay: localDay, localHour: localHour, fmtDay: fmtDay, fmtRange: fmtRange, CAT_LABEL: CAT_LABEL, inHours: inHours };
});
