'use strict';
/* trips — client views: map, trips, statistics, journal, trip map. Read-only; data from /data. */
(function () {
  var ROOT = document.body.dataset.root || './';
  var PAGE = document.body.dataset.page;
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var CATS = { F: 'Abroad', D: 'Home country, away', B: 'Home', U: 'Unknown', T: 'In the air', A: 'In the air', N: 'No data' };
  var AWAY = { F: 1, D: 1, A: 1 };
  var cache = {};
  function load(name) { return cache[name] || (cache[name] = fetch(ROOT + 'data/' + name).then(function (r) { if (!r.ok) throw Error(name + ' ' + r.status); return r.json(); })); }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n0(x) { return Math.round(x || 0).toLocaleString('en-US'); }
  function fmt(d) { var x = new Date(d.slice(0, 10) + 'T12:00:00Z'); return MON[x.getUTCMonth()] + ' ' + x.getUTCDate() + ', ' + x.getUTCFullYear(); }
  // Flight rows (data/flights.json): local departure time ('' for a documented flight with no time) and its number,
  // or the airline when the number is unknown. f[12] is described in flightstats.js.
  function ftime(f) { return f[12] && f[12].nt ? '' : f[0].slice(11, 16); }
  function flabel(f) { return f[8] || (f[12] && f[12].air) || ''; }
  function fmtShort(d) { var x = new Date(d.slice(0, 10) + 'T12:00:00Z'); return MON[x.getUTCMonth()] + ' ' + x.getUTCDate(); }
  function rangeTxt(a, b) { return a === b ? fmt(a) : (a.slice(0, 4) === b.slice(0, 4) ? fmtShort(a) + ' – ' + fmt(b) : fmt(a) + ' – ' + fmt(b)); }
  function spanTxt(a, b) { return a === b ? fmt(a) : a.slice(0, 7) === b.slice(0, 7) ? fmtShort(a) + '–' + (+b.slice(8, 10)) + ', ' + b.slice(0, 4) : rangeTxt(a, b); }
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function wday(d) { return WD[new Date(d + 'T12:00:00Z').getUTCDay()]; }
  function addDays(d, n) { var x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function km(a, b) { var r = Math.PI / 180, p = a[0] * r, q = b[0] * r, h = Math.pow(Math.sin((q - p) / 2), 2) + Math.cos(p) * Math.cos(q) * Math.pow(Math.sin((b[1] - a[1]) * r / 2), 2); return 12742.0176 * Math.asin(Math.min(1, Math.sqrt(h))); }
  function localDay(ms, off) { var m = /([+-])(\d\d):(\d\d)/.exec(off || ''); var o = m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0; return new Date(ms + o * 60000).toISOString().slice(0, 10); }
  function localTime(ms, off) { var m = /([+-])(\d\d):(\d\d)/.exec(off || ''); var o = m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0; return new Date(ms + o * 60000).toISOString().slice(11, 16); }
  function hashGet() { var o = {}; location.hash.slice(1).split('&').forEach(function (kv) { var p = kv.split('='); if (p[0]) o[p[0]] = decodeURIComponent(p[1] || ''); }); return o; }
  function hashSet(o) { var s = Object.keys(o).filter(function (k) { return o[k] !== '' && o[k] != null; }).map(function (k) { return k + '=' + encodeURIComponent(o[k]); }).join('&'); try { history.replaceState(null, '', s ? '#' + s : location.pathname); } catch (e) {} }
  function csv(rows, name) {
    var text = rows.map(function (r) { return r.map(function (c) { c = String(c == null ? '' : c); if (/^[=+\-@]/.test(c)) c = "'" + c; return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(','); }).join('\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  var MI = 1.609344;
  function isDark() { var t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; }
  function dist(kmv) { return n0(kmv / MI) + ' mi <small>' + n0(kmv) + ' km</small>'; }
  (function themeToggle() {
    var b = document.querySelector('[data-theme-toggle]'); if (!b) return;
    var order = ['auto', 'light', 'dark'], icon = { auto: '◐', light: '☀', dark: '☾' }, label = { auto: 'automatic', light: 'light', dark: 'dark' };
    function cur() { return document.documentElement.dataset.theme || 'auto'; }
    function paint() { var c = cur(); b.textContent = icon[c]; b.setAttribute('aria-label', 'Color theme: ' + label[c] + '. Click to change.'); b.title = 'Theme: ' + label[c]; }
    b.addEventListener('click', function () {
      var next = order[(order.indexOf(cur()) + 1) % 3];
      if (next === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
      try { if (next === 'auto') localStorage.removeItem('trips-theme'); else localStorage.setItem('trips-theme', next); } catch (e) {}
      paint(); window.dispatchEvent(new Event('trips-theme'));
    });
    paint();
  })();
  // Data age: a quiet note in the header when the data is more than 30 days old.
  (function staleNote() {
    var f = document.querySelector('.fresh[data-through]'), s = f && f.querySelector('[data-stale]'); if (!s) return;
    var days = Math.floor((Date.now() - Date.parse(f.dataset.through + 'T23:59:59Z')) / 86400e3);
    if (days <= 30) return;
    s.hidden = false; s.textContent = '· ' + days + ' days old'; f.classList.add('is-stale');
    f.title = 'The data is more than 30 days old. Export Timeline from Google Maps on the phone and run the refresh.';
    load('meta.json').then(function (m) { if (m.refreshHint) f.title = 'The data is more than 30 days old. ' + m.refreshHint; }, function () {});
  })();
  function fail(el, e) { if (el) el.innerHTML = '<p class="hint">Could not load the data (' + esc(e.message) + '). Try signing in again.</p>'; }

  // ---------- period control ----------
  // extra: { get: () => page settings, set: settings => apply them } so a saved view also restores the page's controls.
  function Period(root, meta, years, onChange, defaults, extra) {
    var st = { p: defaults || 'all', f: '', t: '' };
    var h = hashGet(); if (h.p) { st.p = h.p; st.f = h.f || ''; st.t = h.t || ''; }
    else { var dv = Views.byId(Views.load().def); if (dv) { st = { p: dv.p, f: dv.f || '', t: dv.t || '' }; if (extra && dv.x) extra.set(dv.x); } }
    var chips = $('.chips', root), from = $('[data-from]', root), to = $('[data-to]', root);
    from.min = to.min = meta.firstDate; from.max = to.max = meta.dataThrough;
    var opts = [['all', 'All time'], ['last12', 'Last 12 months']].concat(years.map(function (y) { return [y, y]; }));
    chips.innerHTML = opts.map(function (o) { return '<button type="button" data-p="' + o[0] + '">' + o[1] + '</button>'; }).join('');
    function bounds() {
      if (st.p === 'all') return [meta.firstDate, meta.dataThrough];
      if (st.p === 'last12') return [addDays(meta.dataThrough, -364), meta.dataThrough];
      if (st.p === 'custom') return [st.f || meta.firstDate, st.t || meta.dataThrough];
      return [st.p + '-01-01', st.p + '-12-31'];
    }
    function paint() {
      chips.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.p === st.p)); });
      var b = bounds(); from.value = b[0]; to.value = b[1];
      if (vbtn) paintViews();
    }
    // ---- saved views: one "★ Views ▾" button before the period chips
    var vwrap = document.createElement('span'); vwrap.className = 'views'; vwrap.innerHTML = '<button type="button" class="vbtn" aria-haspopup="menu" aria-expanded="false"></button>';
    var vrow = document.createElement('div'); vrow.className = 'withviews'; chips.parentNode.insertBefore(vrow, chips); vrow.appendChild(vwrap); vrow.appendChild(chips);
    var vbtn = vwrap.firstChild, vmenu = null;
    function curState() { return { p: st.p, f: st.f, t: st.t === meta.dataThrough ? '' : st.t, x: extra ? extra.get() : null }; }
    function same(v) { var c = curState(); return v.p === c.p && (v.f || '') === (c.f || '') && (v.t || '') === (c.t || '') && (v.builtin || !v.x || !c.x || JSON.stringify(v.x) === JSON.stringify(c.x)); }
    function active() { var m = Views.all().filter(same); return m.filter(function (v) { return !v.builtin; })[0] || m[0]; }
    function paintViews() { var a = active(); vbtn.innerHTML = '★ ' + (a ? esc(a.name) : 'Views') + ' ▾'; vbtn.setAttribute('aria-pressed', String(!!a)); }
    function closeMenu() { if (vmenu) { vmenu.remove(); vmenu = null; vbtn.setAttribute('aria-expanded', 'false'); } }
    function openMenu(html) {
      closeMenu(); vmenu = document.createElement('div'); vmenu.className = 'vmenu'; vmenu.setAttribute('role', 'menu'); vmenu.innerHTML = html; vwrap.appendChild(vmenu); vbtn.setAttribute('aria-expanded', 'true');
      var r = vmenu.getBoundingClientRect(); if (r.right > innerWidth - 8) vmenu.style.left = Math.max(8 - vwrap.getBoundingClientRect().left, innerWidth - 8 - r.width - vwrap.getBoundingClientRect().left) + 'px';
    }
    function listHtml() {
      var a = active(), store = Views.load();
      return Views.all().map(function (v) { return '<button type="button" role="menuitem" data-vpick="' + esc(v.id) + '">' + (a && a.id === v.id ? '● ' : '★ ') + esc(v.name) + (store.def === v.id ? ' <span class="vdot" title="Opens by default"></span>' : '') + '</button>'; }).join('') +
        '<hr><button type="button" role="menuitem" data-vsave>＋ Save current filters</button>' + (a ? '<button type="button" role="menuitem" data-vmanage="' + esc(a.id) + '">Manage “' + esc(a.name) + '”…</button>' : '') +
        (store.def ? '' : '<p class="vnote">The site opens on Last 12 months. Any view can be the one it opens on.</p>');
    }
    function manageHtml(v) {
      var store = Views.load();
      return '<p class="vnote">' + esc(v.name) + (v.builtin ? ' · built in, on every device' : ' · saved in this browser') + '</p>' +
        (store.def === v.id ? '<button type="button" role="menuitem" data-vundef>✓ Opens by default (click to stop)</button>' : '<button type="button" role="menuitem" data-vdef="' + esc(v.id) + '">Open the site here</button>') +
        (v.builtin ? '' : '<button type="button" role="menuitem" data-vrename="' + esc(v.id) + '">Rename</button><button type="button" role="menuitem" data-vdel="' + esc(v.id) + '">Delete</button>');
    }
    vbtn.addEventListener('click', function (e) { e.stopPropagation(); if (vmenu) closeMenu(); else openMenu(listHtml()); });
    vwrap.addEventListener('click', function (e) {
      var b = e.target.closest('.vmenu button'); if (!b) return; e.stopPropagation();
      var d = b.dataset, store = Views.load();
      if (d.vpick) { var v = Views.byId(d.vpick); st = { p: v.p, f: v.f || '', t: v.t || '' }; if (extra && v.x) extra.set(v.x); closeMenu(); paint(); onChange(); return; }
      if ('vsave' in d) { var n = prompt('Name this view', st.p === 'custom' ? 'Since ' + (st.f || '').slice(0, 4) : 'My view'); if (!n) return; var c = curState(); c.id = 'v' + Date.now(); c.name = n.slice(0, 40); store.views.push(c); if (confirm('Open the site on “' + c.name + '” from now on?')) store.def = c.id; Views.save(store); closeMenu(); paintViews(); return; }
      if (d.vmanage) { openMenu(manageHtml(Views.byId(d.vmanage))); return; }
      if (d.vdef) store.def = d.vdef; else if ('vundef' in d) store.def = '';
      else if (d.vrename) { var w = store.views.filter(function (x) { return x.id === d.vrename; })[0], nn = w && prompt('New name', w.name); if (nn) w.name = nn.slice(0, 40); }
      else if (d.vdel) { if (!confirm('Delete this view?')) return; store.views = store.views.filter(function (x) { return x.id !== d.vdel; }); if (store.def === d.vdel) store.def = ''; }
      Views.save(store); closeMenu(); paintViews();
    });
    document.addEventListener('click', function (e) { if (vmenu && !vwrap.contains(e.target)) closeMenu(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
    chips.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; st.p = b.dataset.p; st.f = st.t = ''; paint(); onChange(); });
    function custom() { st.p = 'custom'; st.f = from.value; st.t = to.value; paint(); onChange(); }
    from.addEventListener('change', custom); to.addEventListener('change', custom);
    paint();
    return { bounds: bounds, state: function () { return st; }, sync: paintViews };
  }
  // Saved views live in this browser (the site is read-only); an optional built-in view (config "site.sinceView") is on every device.
  var Views = (function () {
    var KEY = 'trips-views', BUILTIN = [];
    var hv = document.querySelector('[data-since-view]'); // config "site.sinceView", written into the header by the build
    if (hv) { try { var sv = JSON.parse(hv.getAttribute('data-since-view')); BUILTIN.push({ id: sv.id, name: sv.name, p: 'custom', f: sv.from, t: '', builtin: 1 }); } catch (e) {} }
    function load() { try { var v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (v && Array.isArray(v.views)) return v; } catch (e) {} return { views: [], def: '' }; }
    function save(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { alert('This browser is not saving views (private window?).'); } }
    function all() { return BUILTIN.concat(load().views); }
    function byId(id) { return id ? all().filter(function (v) { return v.id === id; })[0] : null; }
    return { load: load, save: save, all: all, byId: byId };
  })();
  function yearsOf(meta) { var out = []; for (var y = +meta.dataThrough.slice(0, 4); y >= +meta.firstDate.slice(0, 4); y--) out.push(String(y)); return out; }

  // ---------- grouping helpers ----------
  function groupKey(level, p, places) {
    var pl = places[p]; if (!pl) return null;
    if (level === 'country') return { k: pl[3], name: pl[4] };
    if (level === 'region') return { k: pl[3] + '|' + pl[2], name: (pl[2] || pl[1]) + ', ' + pl[4] };
    return { k: pl[3] + '|' + pl[1], name: pl[1] + (pl[3] ? ', ' + pl[4] : '') };
  }
  // Home point on a day: the last home base (meta.bases, from the config's "homes") that started on or before it.
  function homeOf(day, meta) { var h = meta.bases[0]; meta.bases.forEach(function (b) { if (day >= b.start) h = b; }); return h.home; }
  // "Home was A until <date> and B since <date>." plus the data-gap note, for Statistics.
  function homesNote(meta) {
    var b = meta.bases, t;
    if (b.length === 1) t = 'Home was ' + b[0].base + '.';
    else t = 'Home was ' + b.map(function (x, i) { return i === 0 ? x.base + ' until ' + fmt(x.end) : i === b.length - 1 ? x.base + ' since ' + fmt(x.start) : x.base + ' from ' + fmt(x.start) + ' to ' + fmt(x.end); }).join(b.length > 2 ? ', ' : ' and ') + '.';
    return t + (meta.gapNote ? ' ' + meta.gapNote : '');
  }
  // World map crop for the flight dashboards: the longitudes the airports span, padded, when narrower than half the world.
  function cropFor(marks) {
    var lo = 180, hi = -180; marks.forEach(function (m) { lo = Math.min(lo, m[1]); hi = Math.max(hi, m[1]); });
    lo = Math.max(-180, Math.floor(lo - 10)); hi = Math.min(180, Math.ceil(hi + 15));
    return hi - lo <= 180 ? [lo, hi] : null;
  }
  // Default map view until data frames it (config "map": {"center": [lat, lon], "zoom": z}).
  var VIEW = { center: [20, 0], zoom: 2 };
  load('meta.json').then(function (m) { if (m.map) VIEW = m.map; }, function () {});

  // ---------- named places ----------
  // named[i] = [name, category, confidence h|m|l]; visits carry i as v[6] (-1 or missing = no name).
  function loadNamed() { return load('named.json').catch(function () { return []; }); }
  // Calendar events with a place and no GPS stop around them; see build.mjs "calendar stops".
  function loadCalendar() { return load('calendar.json').catch(function () { return []; }); }
  function mealSlot(hhmm) { var h = parseInt(hhmm, 10); return h >= 5 && h <= 10 ? 'b' : h >= 11 && h <= 15 ? 'l' : h >= 17 && h <= 23 ? 'd' : ''; }
  function namedOf(v, named) { return v[6] != null && v[6] >= 0 ? named[v[6]] : null; }
  var MEAL = { restaurant: 1 }; // cafés and bars keep their plain name: "Dinner at Example Café" reads wrong
  function stopLabel(nm, hhmm) {
    if (nm[2] === 'l') return 'Near ' + nm[0];
    if (nm[1] === 'home') return 'Home';
    if (nm[1] === 'meeting') return 'Meeting at ' + nm[0];
    if (MEAL[nm[1]]) { var h = parseInt(hhmm, 10); return (h >= 5 && h <= 10 ? 'Breakfast at ' : h >= 11 && h <= 15 ? 'Lunch at ' : h >= 17 && h <= 23 ? 'Dinner at ' : '') + nm[0]; }
    return nm[0];
  }

  // ---------- map page ----------
  function mapPage() {
    Promise.all([load('meta.json'), load('places.json'), load('visits.json'), load('nights.json'), loadNamed()]).then(function (d) {
      var meta = d[0], places = d[1], visits = d[2], nights = d[3], named = d[4];
      var el = $('#map'), green = isDark() ? '#8cc5a5' : '#285a47';
      window.addEventListener('trips-theme', function () { green = isDark() ? '#8cc5a5' : '#285a47'; draw(); });
      var map = L.map(el, { scrollWheelZoom: false, worldCopyJump: true, preferCanvas: true }).setView(VIEW.center, VIEW.zoom);
      map.on('click', function () { map.scrollWheelZoom.enable(); }); map.on('mouseout', function () { map.scrollWheelZoom.disable(); });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
      var layer = L.layerGroup().addTo(map), extra = L.layerGroup().addTo(map), markers = {};
      var ctl = { level: $('[data-level]'), measure: $('[data-measure]'), style: $('[data-style]'), home: $('[data-home]'), paths: $('[data-paths]'), flights: $('[data-flights]') };
      var h = hashGet(); ['level', 'measure', 'style'].forEach(function (k) { if (h[k]) ctl[k].value = h[k]; }); ctl.home.checked = h.home === '1'; ctl.paths.checked = h.paths === '1'; ctl.flights.checked = h.flights === '1';
      var period = Period($('[data-period]'), meta, yearsOf(meta), draw, 'last12', {
        get: function () { return { level: ctl.level.value, measure: ctl.measure.value, style: ctl.style.value, home: ctl.home.checked, paths: ctl.paths.checked, flights: ctl.flights.checked }; },
        set: function (x) { ['level', 'measure', 'style'].forEach(function (k) { if (x[k]) ctl[k].value = x[k]; }); ['home', 'paths', 'flights'].forEach(function (k) { ctl[k].checked = !!x[k]; }); } });
      var first = true;
      Object.keys(ctl).forEach(function (k) { ctl[k].addEventListener('change', draw); });
      function draw() {
        var b = period.bounds(), lv = ctl.level.value, me = ctl.measure.value, inclHome = ctl.home.checked; period.sync();
        hashSet(Object.assign({}, period.state(), { level: lv, measure: me, style: ctl.style.value, home: inclHome ? 1 : '', paths: ctl.paths.checked ? 1 : '', flights: ctl.flights.checked ? 1 : '' }));
        var g = {};
        function add(key, name, lat, lon, day) {
          var x = g[key] || (g[key] = { name: name, v: 0, lat: 0, lon: 0, w: 0, first: day, last: day, days: {} });
          x.v++; x.lat += lat; x.lon += lon; x.w++; if (day < x.first) x.first = day; if (day > x.last) x.last = day;
        }
        if (me === 'nights') {
          nights.forEach(function (n) {
            if (n[0] < b[0] || n[0] > b[1] || n[2] < 0) return;
            if (!AWAY[n[1]] && !(inclHome && n[1] === 'B')) return;
            var key = groupKey(lv === 'stop' ? 'city' : lv, n[2], places); if (!key) return;
            add(key.k, key.name, places[n[2]][5], places[n[2]][6], n[0]);
          });
        } else {
          visits.forEach(function (v) {
            var day = localDay(v[0], v[5]); if (day < b[0] || day > b[1]) return;
            if (!inclHome && km([v[2], v[3]], homeOf(day, meta)) < 30) return;
            var nm = lv === 'stop' ? namedOf(v, named) : null, metroName = places[v[4]] ? places[v[4]][1] : 'Stop';
            var key = lv === 'stop' ? (nm ? { k: 'p' + v[6], name: (nm[2] === 'l' ? 'Near ' : '') + nm[0] + ' · ' + metroName } : { k: v[2].toFixed(3) + ',' + v[3].toFixed(3), name: metroName }) : groupKey(lv, v[4], places);
            if (!key) return;
            if (me === 'days') { var x = g[key.k]; if (x && x.days[day]) return; add(key.k, key.name, v[2], v[3], day); g[key.k].days[day] = 1; }
            else add(key.k, key.name, v[2], v[3], day);
          });
        }
        var rows = Object.keys(g).map(function (k) { var x = g[k]; return { k: k, name: x.name, v: x.v, lat: x.lat / x.w, lon: x.lon / x.w, first: x.first, last: x.last }; }).sort(function (a, c) { return c.v - a.v; });
        cur = { rows: rows, lv: lv === 'stop' && me === 'nights' ? 'city' : lv, unit: { nights: 'nights', days: 'days', visits: 'visits' }[me], b: b };
        closeCard();
        layer.clearLayers(); markers = {};
        var max = rows.length ? rows[0].v : 1, unit = { nights: 'nights', days: 'days', visits: 'visits' }[me], style = ctl.style.value;
        if (style === 'heat') {
          var cell = lv === 'country' ? 4 : lv === 'region' ? 1 : 0.25, hg = {};
          rows.forEach(function (r) { var k = (Math.round(r.lat / cell) * cell) + ',' + (Math.round(r.lon / cell) * cell); hg[k] = (hg[k] || 0) + r.v; });
          var hmax = Math.max.apply(null, Object.values(hg).concat([1]));
          Object.keys(hg).forEach(function (k) { var p = k.split(',').map(Number), w = Math.log(1 + hg[k]) / Math.log(1 + hmax); L.rectangle([[p[0] - cell / 2, p[1] - cell / 2], [p[0] + cell / 2, p[1] + cell / 2]], { stroke: false, fillColor: green, fillOpacity: .15 + .7 * w }).bindTooltip(n0(hg[k]) + ' ' + unit).addTo(layer); });
        }
        rows.forEach(function (r) {
          var w = Math.sqrt(r.v / max), lw = Math.log(1 + r.v) / Math.log(1 + max);
          var opt = style === 'size' ? { radius: 4 + 22 * w, color: green, weight: 1, fillColor: green, fillOpacity: .35 }
            : style === 'color' ? { radius: 7, stroke: false, fillColor: green, fillOpacity: .15 + .85 * lw }
            : { radius: 3, stroke: false, fillColor: green, fillOpacity: .9 };
          markers[r.k] = L.circleMarker([r.lat, r.lon], opt).bindTooltip(esc(r.name)).on('click', function () { openPlace(r); }).addTo(layer);
        });
        $('[data-summary]').innerHTML = '<strong>' + n0(rows.length) + '</strong> ' + ({ country: 'countries', region: 'regions', city: 'cities', stop: 'stops' }[lv]) + ' · <strong>' + n0(rows.reduce(function (a, r) { return a + r.v; }, 0)) + '</strong> ' + unit + ' · ' + rangeTxt(b[0], b[1]);
        $('[data-rank]').innerHTML = rows.slice(0, 150).map(function (r) { return '<li><button type="button" data-k="' + esc(r.k) + '"><span>' + esc(r.name) + '<small>' + rangeTxt(r.first, r.last) + '</small></span><em>' + n0(r.v) + '</em></button></li>'; }).join('') || '<li class="hint">Nothing recorded in this period.</li>';
        if (rows.length && (first || true)) { var pts = rows.slice(0, 60).map(function (r) { return [r.lat, r.lon]; }); map.fitBounds(pts, { padding: [30, 30], maxZoom: 9 }); first = false; }
        drawExtra(b);
      }
      $('[data-rank]').addEventListener('click', function (e) { var bt = e.target.closest('button'); if (!bt) return; var r = cur.rows.find(function (x) { return x.k === bt.dataset.k; }); if (r) { map.setView([r.lat, r.lon], Math.max(map.getZoom(), 7)); openPlace(r); el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } });
      // ---- place card and visit list: every stay in that place, each linking to its Journal day
      var cur = { rows: [] }, card = $('[data-pcard]'), sheet = $('[data-sheet]');
      function visitKey(v, lv) {
        if (lv === 'stop') { var nm = namedOf(v, named); return nm ? 'p' + v[6] : v[2].toFixed(3) + ',' + v[3].toFixed(3); }
        var k = groupKey(lv, v[4], places); return k ? k.k : null;
      }
      function staysOf(r) {
        var days = {};
        visits.forEach(function (v) { var d = localDay(v[0], v[5]); if (d < cur.b[0] || d > cur.b[1] || visitKey(v, cur.lv) !== r.k) return; (days[d] = days[d] || []).push(v); });
        var out = [];
        Object.keys(days).sort().forEach(function (d) { var last = out[out.length - 1]; if (last && addDays(last.to, 1) === d) { last.to = d; last.n++; last.vs = last.vs.concat(days[d]); } else out.push({ from: d, to: d, n: 1, vs: days[d].slice() }); });
        out.forEach(function (st) {
          var best = {}, top = null;
          st.vs.forEach(function (v) { var nm = namedOf(v, named); if (!nm || nm[2] === 'l' || ['home', 'airport', 'transport', 'address'].indexOf(nm[1]) >= 0) return; best[nm[0]] = (best[nm[0]] || 0) + (v[1] - v[0]); });
          Object.keys(best).forEach(function (k) { if (!top || best[k] > best[top]) top = k; }); st.top = top;
        });
        return out.reverse();
      }
      function staysHtml(list) {
        return '<ul class="stays">' + list.map(function (st) { return '<li><a href="' + ROOT + 'journal/#m=' + st.from.slice(0, 7) + '&d=' + st.from + '"><span>' + spanTxt(st.from, st.to) + '</span><small>' + esc(st.top || 'No named places') + '</small><em>' + st.n + (st.n === 1 ? ' day' : ' days') + ' ›</em></a></li>'; }).join('') + '</ul>';
      }
      function openPlace(r) {
        var st = staysOf(r); card._r = r; card._st = st;
        card.innerHTML = '<button type="button" class="closex" data-card-close aria-label="Close">×</button><h3>' + esc(r.name) + '</h3><p class="sub">' + n0(r.v) + ' ' + cur.unit + ' · ' + st.length + (st.length === 1 ? ' visit' : ' visits') + '</p>' +
          (st.length ? staysHtml(st.slice(0, 3)) : '<p class="hint">No visit records in this period (nights only).</p>') + (st.length > 3 ? '<button type="button" class="linkbtn" data-card-all>All ' + st.length + ' visits</button>' : '');
        card.hidden = false;
      }
      function closeCard() { if (card) card.hidden = true; }
      function openSheet(html) { $('[data-sheet-body]').innerHTML = html; sheet.hidden = false; document.body.classList.add('sheet-open'); sheet.querySelector('.closex').focus(); }
      function closeSheet() { sheet.hidden = true; document.body.classList.remove('sheet-open'); }
      card.addEventListener('click', function (e) {
        if (e.target.closest('[data-card-close]')) closeCard();
        if (e.target.closest('[data-card-all]')) openSheet('<h2>' + esc(card._r.name) + '</h2><p class="sub">' + card._st.length + ' visits · ' + rangeTxt(cur.b[0], cur.b[1]) + '</p>' + staysHtml(card._st));
      });
      sheet.addEventListener('click', function (e) { if (e.target === sheet || e.target.closest('[data-sheet-close]')) closeSheet(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeSheet(); document.body.classList.remove('filters-open'); } });
      // ---- filters sheet on small screens: period chips stay above the map, the rest opens full screen
      var dates = $('[data-period] .dates'), periodBox = $('[data-period]'), mq = matchMedia('(max-width: 900px)');
      function placeDates() { if (mq.matches) $('[data-sheetdates]').appendChild(dates); else periodBox.appendChild(dates); }
      placeDates(); if (mq.addEventListener) mq.addEventListener('change', function () { placeDates(); map.invalidateSize(); });
      setTimeout(function () { map.invalidateSize(); }, 150); window.addEventListener('resize', function () { map.invalidateSize(); });
      $('[data-filters]').addEventListener('click', function () { document.body.classList.add('filters-open'); });
      $('[data-filters-done]').addEventListener('click', function () { document.body.classList.remove('filters-open'); });
      onThisDay(meta, places, visits, nights, named);
      function drawExtra(b) {
        extra.clearLayers();
        if (ctl.flights.checked) load('flights.json').then(function (fl) { fl.forEach(function (f) { var day = f[0].slice(0, 10); if (day < b[0] || day > b[1]) return; L.polyline([[f[9][0], f[9][1]], [f[9][2], f[9][3]]], { color: '#b87022', weight: 1.5, opacity: .6 }).bindTooltip(esc(f[3]) + ' → ' + esc(f[4]) + ' · ' + fmt(day)).addTo(extra); }); });
        if (ctl.paths.checked) {
          var y0 = +b[0].slice(0, 4), y1 = +b[1].slice(0, 4), lo = Date.parse(b[0] + 'T00:00:00Z') / 1000 - 86400, hi = Date.parse(b[1] + 'T23:59:59Z') / 1000 + 86400;
          for (var y = y0; y <= y1; y++) (function (y) { load('paths/' + y + '.json').then(function (ps) { ps.forEach(function (p) { if (p[0] < lo || p[0] > hi || p[1].length < 2) return; L.polyline(p[1], { color: green, weight: 1, opacity: .45, interactive: false }).addTo(extra); }); }).catch(function () {}); })(y);
        }
      }
      draw();
    }).catch(function (e) { fail($('[data-rank]'), e); });
  }

  // ---------- On this day ----------
  function onThisDay(meta, places, visits, nights, named) {
    var box = $('[data-otd]'); if (!box) return;
    load('flights.json').then(function (flights) {
      var nightBy = {}; nights.forEach(function (n) { nightBy[n[0]] = n; });
      var now = new Date(), md = String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0'), thisY = now.getFullYear();
      var byDay = {}; visits.forEach(function (v) { var k = localDay(v[0], v[5]); if (k.slice(5) === md) (byDay[k] = byDay[k] || []).push(v); });
      var rows = [];
      for (var y = thisY - 1; y >= +meta.firstDate.slice(0, 4); y--) {
        var day = y + '-' + md, vs = byDay[day] || [], n = nightBy[addDays(day, 1)];
        if (!vs.length && !n) continue;
        if (n && n[1] === 'N' && !vs.length) continue;
        var city = n && n[2] >= 0 ? places[n[2]][1] : vs.length && places[vs[0][4]] ? places[vs[0][4]][1] : '';
        var best = null; vs.forEach(function (v) { var nm = namedOf(v, named), pc = places[v[4]] ? places[v[4]][1] : ''; if (nm && ['home', 'airport', 'lodging', 'transport', 'address', 'residence'].indexOf(nm[1]) < 0 && nm[2] !== 'l' && pc === city && (!best || v[1] - v[0] > best[1] - best[0])) best = v; });
        var fl = flights.filter(function (f) { return f[0].slice(0, 10) === day; }), flown = fl.length ? fl[0][3] + ' → ' + fl[fl.length - 1][4] : '';
        if (!city && !flown) continue;
        rows.push({ y: y, ago: thisY - y, day: day, city: flown || city, flew: !!flown, home: n && n[1] === 'B' && !flown, place: best ? namedOf(best, named)[0] : '' });
      }
      if (!rows.length) return;
      var link = function (r) { return ROOT + 'journal/#m=' + r.day.slice(0, 7) + '&d=' + r.day; };
      var ago = function (r) { return r.ago === 1 ? 'a year ago' : r.ago + ' years ago'; };
      var where = function (r) { return r.flew ? 'flying <a href="' + link(r) + '">' + esc(r.city) + '</a>' : 'in <a href="' + link(r) + '">' + esc(r.city) + '</a>' + (r.place ? ', at ' + esc(r.place) : ''); };
      var f = rows[0], away = rows.filter(function (r) { return !r.home; })[0];
      var head = f.home ? ago(f) + ' you were home in ' + esc(f.city) + (away ? '. ' + ago(away).replace(/^a/, 'A') + ', ' + where(away) + '.' : '.') : ago(f) + ' you were ' + where(f) + '.';
      box.innerHTML = '<div class="k">On this day · ' + fmtShort(now.toISOString().slice(0, 10)) + '</div><p class="h">' + head.charAt(0).toUpperCase() + head.slice(1) + '</p><ul>' +
        rows.slice(0, 5).map(function (r) { return '<li><b>' + r.y + '</b><a href="' + link(r) + '">' + (r.home ? 'Home' : (r.flew ? '✈ ' : '') + esc(r.city)) + (r.place && !r.home ? ' · ' + esc(r.place) : '') + '</a></li>'; }).join('') +
        '</ul><p class="more"><a href="' + ROOT + 'year/?y=' + (thisY - 1) + '">Your ' + (thisY - 1) + ' in review ›</a></p>';
      box.hidden = false;
    }).catch(function () {});
  }

  // ---------- trip names: cities + route line; Airports and Full names one click away ----------
  var NAMES_KEY = 'trips-names';
  function namesPref() { try { var v = localStorage.getItem(NAMES_KEY); return v === 'airports' || v === 'full' ? v : 'cities'; } catch (e) { return 'cities'; } }
  function routeHtml(r) { return esc(r).split('–').map(function (c) { return c === c.toLowerCase() ? '<small title="Connection">' + c.toUpperCase() + '</small>' : c; }).join('–'); }
  function tripLabel(t) { var p = namesPref(); return p === 'full' ? t.title : p === 'airports' && t.route ? t.route.toUpperCase() : (t.short || t.title); }
  function tripNameHtml(t) {
    var p = namesPref();
    if (p === 'full') return '<h3>' + esc(t.title) + '</h3>';
    if (p === 'airports' && t.route) return '<h3 class="route">' + routeHtml(t.route) + '</h3>';
    return '<h3>' + esc(t.short || t.title) + '</h3>' + (t.route ? '<p class="routeline route">' + routeHtml(t.route) + '</p>' : '');
  }

  // ---------- trips page ----------
  function tripsPage() {
    Promise.all([load('trips.json'), load('meta.json')]).then(function (td) {
      var trips = td[0], tmeta = td[1];
      var idx = null;
      var q = $('[data-q]'), yr = $('[data-year]'), st = $('[data-status]'), orgBox = $('[data-org]'), org = '';
      var years = Array.from(new Set(trips.map(function (t) { return t.leave.slice(0, 4); }))).sort().reverse();
      yr.innerHTML += years.map(function (y) { return '<option>' + y + '</option>'; }).join('');
      orgBox.innerHTML = [['', 'Everything']].concat((tmeta.orgs || []).map(function (o) { return [o, o]; }), [['?', 'Not set']]).map(function (o) { return '<button type="button" data-o="' + o[0] + '">' + o[1] + '</button>'; }).join('');
      var h = hashGet(); q.value = h.q || ''; yr.value = h.y || ''; st.value = h.s || ''; org = h.o || '';
      var chipsEl = $('[data-tchips]'), x = [], lastQ = q.value;
      if (chipsEl) onChips(chipsEl, x, function () { render(); });
      function render() {
        hashSet({ q: q.value, y: yr.value, s: st.value, o: org });
        orgBox.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.o === org)); });
        if (q.value !== lastQ) { x.length = 0; lastQ = q.value; }
        var kws = TS ? TS.words(q.value) : [], term = q.value.trim().toLowerCase(), hit = null;
        // Once visits load, the query goes through the same parser as Search and the Journal:
        // "restaurant new york" = trips with a restaurant stop in New York City.
        if (idx && term) {
          var parsed = TS.parse(q.value, idx, new Date()), active = parsed.filters.filter(function (f) { return x.indexOf(f.key) < 0; });
          if (chipsEl) chipsEl.innerHTML = chipsHtml(parsed.filters, x);
          if (active.length) { var r = TS.run(idx, active, { namedOnly: true, minMinutes: 0 }); hit = {}; r.trips.forEach(function (t) { hit[t.id] = 1; }); kws = r.compiled.kws; }
          else hit = 'all';
        } else if (chipsEl) chipsEl.innerHTML = '';
        var list = trips.filter(function (t) {
          if (/^since-/.test(yr.value) ? t.back < (tmeta.sinceView || {}).from : yr.value && t.leave.slice(0, 4) !== yr.value) return false;
          if (st.value && t.status !== st.value) return false;
          if (org === '?' ? t.org : org && t.org.indexOf(org) < 0) return false;
          if (hit) return hit === 'all' || !!hit[t.id];
          if (!TS) return !term || (t.title + ' ' + t.purpose + ' ' + t.countries.join(' ') + ' ' + t.areas.join(' ')).toLowerCase().indexOf(term) >= 0;
          // accent- and typo-tolerant; once visits load, also the names of places visited during the trip
          var hay = (idx ? idx.tripText[t.id] : TS.norm(t.title + ' ' + t.purpose + ' ' + t.org + ' ' + t.countries.join(' ') + ' ' + t.areas.join(' '))).split(' ');
          return kws.every(function (k) { return hay.some(function (w) { return TS.wordMatch(k, w); }); });
        });
        $('[data-count]').textContent = list.length + ' trips · ' + n0(list.reduce(function (a, t) { return a + t.nights; }, 0)) + ' nights';
        var byY = {}; list.forEach(function (t) { (byY[t.leave.slice(0, 4)] = byY[t.leave.slice(0, 4)] || []).push(t); });
        $('[data-list]').innerHTML = Object.keys(byY).sort().reverse().map(function (y) {
          var ts = byY[y];
          return '<section class="year"><div class="yhead"><h2>' + y + '</h2><p class="ysum">' + ts.length + ' trips · ' + n0(ts.reduce(function (a, t) { return a + t.nights; }, 0)) + ' nights</p></div><div class="grid">' + ts.map(function (t) {
            return tripCardHtml(t, t.id + '/', idx ? visitedNote(idx, t, kws) : '');
          }).join('') + '</div></section>';
        }).join('') || '<p class="hint">No trips match.</p>';
      }
      [q, yr, st].forEach(function (x) { x.addEventListener('input', render); });
      var namesBox = $('[data-names]');
      function paintNames() { namesBox.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.n === namesPref())); }); }
      paintNames();
      namesBox.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; try { localStorage.setItem(NAMES_KEY, b.dataset.n); } catch (er) {} paintNames(); render(); });
      orgBox.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; org = b.dataset.o; render(); });
      render();
      // place names visited during each trip: load visits after the list is on screen
      if (TS) Promise.all([load('visits.json'), loadNamed(), load('places.json'), loadCalendar()]).then(function (d) { var m = TS.withCalendar(d[0], d[1], d[3]); idx = TS.createIndex({ meta: tmeta, trips: trips, visits: m.visits, named: m.named, places: d[2] }); if (q.value.trim()) render(); }).catch(function () {});
    }).catch(function (e) { fail($('[data-list]'), e); });
  }

  // ---------- chart tooltips: any element with data-tip (first line bold, lines split by \n) ----------
  // Hover with a mouse, tap on touch, Tab to focus with the keyboard; Escape, scrolling or a tap elsewhere hides it.
  var tipEl = null, tipFor = null;
  function tipShow(el) {
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'ctip'; tipEl.id = 'ctip'; tipEl.setAttribute('role', 'tooltip'); document.body.appendChild(tipEl); }
    tipEl.innerHTML = el.getAttribute('data-tip').split('\n').map(function (l, i) { return i ? '<span>' + esc(l) + '</span>' : '<b>' + esc(l) + '</b>'; }).join('');
    tipEl.hidden = false; tipFor = el; el.setAttribute('aria-describedby', 'ctip'); el.classList.add('tipping');
    var r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    var x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8), y = r.top - h - 8;
    if (y < 8) y = r.bottom + 8;
    tipEl.style.left = (x + window.scrollX) + 'px'; tipEl.style.top = (y + window.scrollY) + 'px';
  }
  function tipHide() { if (tipEl) tipEl.hidden = true; if (tipFor) { tipFor.removeAttribute('aria-describedby'); tipFor.classList.remove('tipping'); } tipFor = null; }
  document.addEventListener('mouseover', function (e) { var el = e.target.closest && e.target.closest('[data-tip]'); if (el) { if (el !== tipFor) tipShow(el); } else if (tipFor) tipHide(); });
  document.addEventListener('focusin', function (e) { var el = e.target.closest && e.target.closest('[data-tip]'); if (el) tipShow(el); });
  document.addEventListener('focusout', function () { tipHide(); });
  document.addEventListener('click', function (e) { var el = e.target.closest && e.target.closest('[data-tip]'); if (el) tipShow(el); else tipHide(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') tipHide(); });
  window.addEventListener('scroll', function () { if (tipFor) tipHide(); }, { passive: true });

  // ---------- statistics page ----------
  function statsPage() {
    Promise.all([load('meta.json'), load('places.json'), load('nights.json'), load('trips.json'), load('flights.json'), load('modes.json'), load('days.json').catch(function () { return null; })]).then(function (d) {
      var meta = d[0], places = d[1], nights = d[2], trips = d[3], flights = d[4], modes = d[5], days = d[6];
      var grp = $('[data-group]'), table = $('[data-table]'), sort = { col: null, dir: -1 }, current = { head: [], rows: [] };
      var h = hashGet(); if (h.g) grp.value = h.g;
      var period = Period($('[data-period]'), meta, yearsOf(meta), render, 'last12', { get: function () { return { group: grp.value }; }, set: function (x) { if (x.group) grp.value = x.group; } });
      grp.addEventListener('change', function () { sort.col = null; render(); });
      function inR(day, b) { return day >= b[0] && day <= b[1]; }
      function render() {
        var b = period.bounds(), g = grp.value; period.sync(); hashSet(Object.assign({}, period.state(), { g: g }));
        var ns = nights.filter(function (n) { return inR(n[0], b); }), fl = flights.filter(function (f) { return inR(f[0].slice(0, 10), b); }), ts = trips.filter(function (t) { return inR(t.leave, b); });
        var c = { F: 0, D: 0, B: 0, U: 0, T: 0, A: 0, N: 0 }; ns.forEach(function (n) { c[n[1]]++; });
        var mk = { air: 0, car: 0, walk: 0 }; Object.keys(modes).forEach(function (day) { if (!inR(day, b)) return; var m = modes[day]; mk.air += m.air || 0; mk.car += m.car || 0; mk.walk += m.walk || 0; });
        var countries = {}, cities = {}; ns.forEach(function (n) { if (AWAY[n[1]] && n[2] >= 0) { countries[places[n[2]][3]] = 1; cities[places[n[2]][1]] = 1; } });
        var tent = ns.filter(function (n) { return n[5] === 1 && AWAY[n[1]]; }).length, tentAll = ns.filter(function (n) { return n[5] === 1; }).length;
        var kp = [[c.F + c.D + c.A, 'nights away', c.F + ' abroad · ' + c.D + ' home country · ' + c.A + ' in the air' + (tent ? ' · incl. ' + tent + ' tentative' : '')], [ts.length, 'trips', Object.keys(countries).length + ' countries · ' + Object.keys(cities).length + ' cities'],
          [mk.air / MI, 'miles by air', n0(mk.air) + ' km · ' + fl.length + ' flight segments'], [mk.car / MI, 'miles by car', n0(mk.car) + ' km']];
        $('[data-kpis]').innerHTML = kp.map(function (k) { return '<div class="kpi"><b>' + n0(k[0]) + '</b><span>' + k[1] + '</span><small>' + k[2] + '</small></div>'; }).join('');
        // Data coverage: not a headline card. A line at the foot of the page always,
        // and a quiet warning under the cards only when gaps are large enough to make the totals misleading.
        var gaps = c.U + c.T + c.N, share = ns.length ? gaps / ns.length : 0;
        var cov = gaps ? n0(gaps) + ' of ' + n0(ns.length) + ' nights in this period have no data (' + n0(c.U + c.T) + ' unknown · ' + n0(c.N) + ' with no Google records)' + (tentAll ? '; ' + tentAll + ' more are counted tentatively' : '') + '.' : 'Every night in this period has data' + (tentAll ? ' (' + tentAll + ' counted tentatively)' : '') + '.';
        var warn = $('[data-coverage]'); if (!warn) { warn = document.createElement('p'); warn.className = 'hint coverage'; warn.setAttribute('data-coverage', ''); $('[data-kpis]').after(warn); }
        warn.hidden = share <= 0.1; warn.textContent = 'Partial data: ' + Math.round(share * 100) + '% of nights in this period have no data, so these totals undercount. Details at the foot of the page.';
        var foot = $('[data-covfoot]'); if (!foot) { foot = document.createElement('p'); foot.className = 'hint'; foot.setAttribute('data-covfoot', ''); $('[data-note]').after(foot); }
        foot.textContent = 'Data coverage: ' + cov;
        var head, rows;
        if (g === 'year' || g === 'quarter' || g === 'month') {
          var keyOf = function (day) { return g === 'year' ? day.slice(0, 4) : g === 'month' ? day.slice(0, 7) : day.slice(0, 4) + ' Q' + (Math.floor((+day.slice(5, 7) - 1) / 3) + 1); };
          var label = function (k) { return g === 'month' ? MON[+k.slice(5, 7) - 1] + ' ' + k.slice(0, 4) : k; };
          var acc = {};
          function A(k) { return acc[k] || (acc[k] = { away: 0, F: 0, D: 0, B: 0, unk: 0, trips: 0, fl: 0, air: 0, car: 0, walk: 0 }); }
          ns.forEach(function (n) { var a = A(keyOf(n[0])); if (AWAY[n[1]]) a.away++; if (n[1] === 'F') a.F++; if (n[1] === 'D') a.D++; if (n[1] === 'B') a.B++; if (n[1] === 'U' || n[1] === 'T' || n[1] === 'N') a.unk++; });
          ts.forEach(function (t) { A(keyOf(t.leave)).trips++; }); fl.forEach(function (f) { A(keyOf(f[0])).fl++; });
          Object.keys(modes).forEach(function (day) { if (!inR(day, b)) return; var a = A(keyOf(day)), m = modes[day]; a.air += m.air || 0; a.car += m.car || 0; a.walk += m.walk || 0; });
          head = [g === 'year' ? 'Year' : g === 'month' ? 'Month' : 'Quarter', 'Nights away', 'Abroad', 'Home country', 'Home', 'No data / unknown', 'Trips', 'Flights', 'Air', 'Car'];
          rows = Object.keys(acc).sort().reverse().map(function (k) { var a = acc[k]; return [label(k), a.away, a.F, a.D, a.B, a.unk, a.trips, a.fl, Math.round(a.air), Math.round(a.car)]; });
        } else if (g === 'country' || g === 'city') {
          var acc2 = {};
          ns.forEach(function (n) { if (!AWAY[n[1]] || n[2] < 0) return; var pl = places[n[2]], k = g === 'country' ? pl[4] : pl[1] + ', ' + pl[4]; var a = acc2[k] || (acc2[k] = { n: 0, first: n[0], last: n[0], F: 0 }); a.n++; if (n[1] === 'F') a.F++; if (n[0] < a.first) a.first = n[0]; if (n[0] > a.last) a.last = n[0]; });
          head = [g === 'country' ? 'Country' : 'City', 'Nights away', 'Abroad', 'First night', 'Last night'];
          rows = Object.keys(acc2).map(function (k) { var a = acc2[k]; return [k, a.n, a.F, a.first, a.last]; }).sort(function (x, y) { return y[1] - x[1]; });
          if (g === 'country' && days) {  // days with presence in the period, beside nights
            var dc = {}; days.days.forEach(function (r) { if (!inR(r[0], b)) return; r[1].split(',').forEach(function (c) { var nm = days.countries[c] || c; dc[nm] = (dc[nm] || 0) + 1; }); });
            head.splice(1, 0, 'Days');
            Object.keys(dc).forEach(function (k) { if (!acc2[k]) rows.push([k, 0, 0, '', '']); });
            rows = rows.map(function (r) { return [r[0], dc[r[0]] || 0].concat(r.slice(1)); }).sort(function (x, y) { return y[1] - x[1]; });
          }
        } else if (g === 'trip') {
          head = ['Trip', 'Leave', 'Back', 'Nights', 'For', 'Status', 'Flights', 'Air'];
          rows = ts.map(function (t) { return [t.title, t.leave, t.back, t.nights, t.org || '—', t.status, t.flights, t.km]; });
        } else {
          var acc3 = {}; ts.forEach(function (t) { var k = t.org || 'Not set'; var a = acc3[k] || (acc3[k] = { trips: 0, n: 0, fl: 0, km: 0 }); a.trips++; a.n += t.nights; a.fl += t.flights; a.km += t.km; });
          head = ['For', 'Trips', 'Nights', 'Flights', 'Air'];
          rows = Object.keys(acc3).map(function (k) { var a = acc3[k]; return [k, a.trips, a.n, a.fl, Math.round(a.km)]; }).sort(function (x, y) { return y[2] - x[2]; });
        }
        if (sort.col != null) rows.sort(function (x, y) { var p = x[sort.col], q = y[sort.col]; return (typeof p === 'number' ? p - q : String(p).localeCompare(String(q))) * sort.dir; });
        var DIST = {}; head.forEach(function (x, i) { if (x === 'Air' || x === 'Car' || x === 'Walk') DIST[i] = 1; });
        current = { head: head, rows: rows, dist: DIST };
        var barCol = 1, max = Math.max.apply(null, rows.map(function (r) { return +r[barCol] || 0; }).concat([1]));
        var NUM = {}; head.forEach(function (x, i) { NUM[i] = rows.length ? typeof rows[0][i] === 'number' : false; });
        table.innerHTML = '<thead><tr>' + head.map(function (x, i) { return '<th' + (NUM[i] ? ' class="num"' : '') + '><button type="button" data-col="' + i + '">' + esc(x) + (sort.col === i ? (sort.dir < 0 ? ' ↓' : ' ↑') : '') + '</button></th>'; }).join('') + '</tr></thead><tbody>' +
          rows.map(function (r) { return '<tr>' + r.map(function (x, i) { var v = DIST[i] ? dist(x) : typeof x === 'number' ? n0(x) : (/^\d{4}-\d\d-\d\d$/.test(x) ? fmt(x) : esc(x)); if (i === barCol && typeof x === 'number') return '<td class="num"><span class="cellbar"><i style="width:' + (x / max * 100) + '%"></i></span>' + v + '</td>'; return '<td' + (typeof x === 'number' ? ' class="num"' : '') + '>' + v + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody>';
        renderFlights(b);
        $('[data-note]').textContent = 'Period ' + rangeTxt(b[0], b[1]) + '. ' + homesNote(meta);
      }
      // ---- My flight journey: a dashboard of flights over the same period
      var FS = window.FlightStats, fj = $('[data-fj]'), fst = { chart: 'year', len: 'time', cty: 'days', open: {} }, dots = null, airports = {}, cn = Object.assign({}, meta.countryNames || {});
      places.forEach(function (p) { cn[p[3]] = p[4]; });
      Promise.all([load('airports.json'), fetch(ROOT + 'assets/worlddots.json').then(function (r) { return r.json(); })]).then(function (x) { airports = x[0]; dots = x[1]; renderFlights(period.bounds()); }).catch(function (e) { fail(fj, e); });
      function renderFlights(b) {
        if (!FS || !dots) return;
        var s = FS.compute(flights, b[0], b[1], airports, cn, meta.airlines || {}), mi = function (k) { return n0(k / MI); };
        if (!s.flights) { fj.innerHTML = '<p class="hint">No flights recorded in this period.</p>'; return; }
        var card = function (cls, label, body) { return '<section class="ucard ' + cls + '"><h2>' + label + '</h2>' + body + '</section>'; };
        var seg = function (k, opts) { return '<span class="seg">' + opts.map(function (o) { return '<button type="button" data-' + k + '="' + o[0] + '" aria-pressed="' + (fst[k] === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</span>'; };
        var list = function (cls, label, total, unit, rows, key, note, fmtv, extra) {
          var open = fst.open[key], shown = open ? rows : rows.slice(0, 5);
          return card(cls, label, '<div class="ubig">' + total + '<small>' + unit + '</small></div><p class="unote">' + (note || '') + '</p>' + FS.barsHtml(shown, Object.assign({ compact: key === 'cities' || key === 'countries' || key === 'airlines', fmt: fmtv }, extra || {})) + (rows.length > 5 ? '<button type="button" class="viewall" data-all="' + key + '">' + (open ? 'Show less' : 'View all ' + rows.length + ' ›') + '</button>' : '') + (extra && extra.foot || ''));
        };
        var share = function (n, of) { return of ? Math.round(n / of * 100) + '%' : '0%'; };
        var hrs = function (h) { return FS.hm(h) + ' gate to gate'; };
        var dst = function (k) { return mi(k) + ' mi · ' + n0(k) + ' km'; };
        // Per-route detail for the tooltips, over the same flights as the dashboard.
        var rt = {};
        flights.forEach(function (f) { var d = f[0].slice(0, 10); if (d < b[0] || d > b[1] || !f[10] || !f[11]) return; var k = f[10] + ' – ' + f[11], a = rt[k] || (rt[k] = { h: 0, km: 0, typ: 0 }); a.h += FS.hours(f); a.km += f[2]; a.typ += FS.typical(f); });
        var apName = function (c) { var a = airports[c]; return a ? a[0] + (cn[a[1]] ? ', ' + cn[a[1]] : '') : ''; };
        var arrivals = s.airportList.reduce(function (t, r) { return t + r[1]; }, 0), cityVisits = s.cityList.reduce(function (t, r) { return t + r[1]; }, 0);
        var fcard = function (label, f) {
          if (!f) return '';
          var A = airports[f[10]] || [f[3]], B = airports[f[11]] || [f[4]];
          return '<div class="fcard"><div class="fh"><strong>' + label + '</strong><span>' + esc(FS.label(f) || 'Flight') + ' · ' + fmt(f[0]) + '</span></div><div class="fr"><div><div class="code">' + esc(f[10] || '—') + '</div><div class="city">' + esc(A[0]) + '</div></div><div class="mid">— ' + FS.hm(FS.hours(f)) + (FS.estimated(f) ? '*' : '') + ' —<small>' + (FS.scheduled(f) ? 'scheduled, gate to gate · ' + esc(FS.gpsText(f)) : FS.info(f).doc ? 'typical for the distance · no GPS' : FS.estimated(f) ? 'typical for the distance' : 'gate to gate by GPS · typical ' + FS.hm(FS.typical(f))) + '</small>' + (FS.delayText(f) ? '<small>' + esc(FS.delayText(f)) + '</small>' : '') + '<small>' + mi(f[2]) + ' mi · ' + n0(f[2]) + ' km</small></div><div><div class="code">' + esc(f[11] || '—') + '</div><div class="city">' + esc(B[0]) + '</div></div></div></div>';
        };
        var marks = s.airportList.map(function (r) { var a = airports[r[0]]; return a ? [a[2], a[3], r[1], r[0] + ' · ' + apName(r[0]) + '\n' + r[1] + (r[1] === 1 ? ' arrival' : ' arrivals') + ' (connections not counted)'] : null; }).filter(Boolean);
        var crop = cropFor(marks);
        var codes = function (cs) { return cs.slice(0, 8).join(', ') + (cs.length > 8 ? ' +' + (cs.length - 8) : ''); };
        var firstAt = function (c) { var d = s.firstSeen.airports[c]; return d ? '\nFirst flight here: ' + fmt(d) + (showNew && s.newAirports.indexOf(c) >= 0 ? ' (new in this period)' : '') : ''; };
        // 'New' only means something when the period starts after your first flight.
        var showNew = b[0] > Object.keys(s.firstSeen.airports).reduce(function (m, c) { var d = s.firstSeen.airports[c]; return d < m ? d : m; }, '9999');
        var chartRows = FS.buckets(flights, b[0], b[1], fst.chart).map(function (k) {
          var when = fst.chart === 'month' ? k.name + (Date.parse(b[1]) - Date.parse(b[0]) > 366 * 864e5 ? ' · all years in the period' : '') : k.name;
          return [k.label, k.flights, when + '\n' + (k.flights ? k.flights + (k.flights === 1 ? ' flight' : ' flights') + ' · ' + share(k.flights, s.flights) + ' of the period\n' + hrs(k.hours) + '\n' + dst(k.km) + (k.top ? '\nMost flown: ' + k.top : '') : 'No flights') + (fst.chart === 'year' && k.newAirports.length ? '\nFirst time at ' + k.newAirports.length + (k.newAirports.length === 1 ? ' airport: ' : ' airports: ') + codes(k.newAirports) : '')];
        });
        var pct = function (n) { return Math.round(n / s.flights * 100) + '%'; };
        var typeTip = function (name, k, note) { return name + '\n' + s.types[k] + (s.types[k] === 1 ? ' flight' : ' flights') + ' · ' + pct(s.types[k]) + ' of all flights' + (note ? ' (' + note + ')' : '') + '\n' + hrs(s.typeHours[k]) + '\n' + dst(s.typeKm[k]); };
        // Countries: days with presence (data/days.json) or flights, one toggle; the 183-day line when the period is a year or less.
        var ctySeg = days ? seg('cty', [['days', 'Days'], ['flights', 'Flights']]) : '';
        var countriesCard = function () {
          var periodDays = Math.round((Date.parse(b[1]) - Date.parse(b[0])) / 864e5) + 1;
          if (fst.cty === 'days' && days) {
            var acc = {};
            days.days.forEach(function (r) { if (r[0] < b[0] || r[0] > b[1]) return; r[1].split(',').forEach(function (c) { var a = acc[c] || (acc[c] = { d: 0, n: 0, br: 0 }); a.d++; }); if (r[2]) r[2].split(',').forEach(function (c) { acc[c].br++; }); if (r[3] && acc[r[3]]) acc[r[3]].n++; });
            var LINE = 183, line = periodDays <= 366;
            var rows = Object.keys(acc).sort(function (x, y) { return acc[y].d - acc[x].d; }).map(function (c) {
              var a = acc[c], nm = days.countries[c] || cn[c] || c;
              return [esc(nm) + (line && a.d >= LINE ? ' <span class="tag">' + LINE + '+</span>' : ''), a.d, nm + '\n' + a.d + (a.d === 1 ? ' day' : ' days') + ' · ' + a.n + (a.n === 1 ? ' night' : ' nights') + '\n' + share(a.d, periodDays) + ' of the ' + n0(periodDays) + ' days in the period' + (a.br ? '\n' + a.br + ' filled in across a silence in the data' : '')];
            });
            return list('w12', 'Countries and territories' + ctySeg, rows.length, 'with presence', rows, 'countries', 'A day counts for every country you were in at any point that day' + (line ? '; the dashed line marks ' + LINE + ' days' : '') + '.', function (n) { return n + (n === 1 ? ' day' : ' days'); },
              { html: true, max: line ? periodDays : 0, line: line ? LINE / periodDays : 0, foot: '<p class="unote cdnote">Travel days count for each country. Positions faster than ' + days.rule.flyoverKmh + ' km/h (in flight) do not count; silences of up to ' + days.rule.bridgeDays + ' days between two records in the same country are filled in. A guide, not tax advice: residency rules differ by country.</p>' });
          }
          return list('w12', 'Countries and territories' + ctySeg, s.countryList.length, 'visited', s.countryList.map(function (r) { return [r[0], r[1], r[0] + '\n' + r[1] + (r[1] === 1 ? ' flight starts' : ' flights start') + ' or end here · ' + pct(r[1]) + ' of all flights']; }), 'countries', 'Flights that start or end in each country', function (n) { return n + (n === 1 ? ' flight' : ' flights'); });
        };
        // Airlines: from each flight number's code, named from your booking emails.
        var airlinesCard = function () {
          var known = s.airlineList.filter(function (r) { return r[0] !== FS.UNKNOWN_AIRLINE; }).length;
          return list('w6', 'Airlines', known, known === 1 ? 'airline' : 'airlines', s.airlineList.map(function (r) { return [r[0], r[1], r[0] + '\n' + r[1] + (r[1] === 1 ? ' flight' : ' flights') + ' · ' + pct(r[1]) + ' of all flights\n' + hrs(s.airlineHours[r[0]]) + '\n' + dst(s.airlineKm[r[0]])]; }), 'airlines', 'From the flight number; names as written in your booking emails', function (n) { return n + (n === 1 ? ' flight' : ' flights'); });
        };
        // Connections: an arrival followed within 8 hours by a departure from the same airport to somewhere else.
        var connectionsCard = function () {
          var by = {}; s.layovers.forEach(function (l) { (by[l.ap] = by[l.ap] || []).push(l.min); });
          var ll = s.longestLayover, h = function (m) { return FS.hm(m / 60); };
          var note = s.layovers.length ? 'Typical wait ' + h(s.layoverMedian) + ' · longest ' + h(ll.min) + ' in ' + ll.ap + ' (' + fmt(ll.day) + ')' : s.connections ? 'Wait times unknown' : 'No connections in this period';
          return list('w6', 'Connections', s.connections, s.connections === 1 ? 'connection' : 'connections', s.connAirportList.map(function (r) { var w = by[r[0]] || []; return [r[0], r[1], r[0] + ' · ' + apName(r[0]) + '\n' + r[1] + (r[1] === 1 ? ' connection' : ' connections') + (w.length ? '\nTypical wait ' + h(FS.median(w)) + ' · longest ' + h(Math.max.apply(null, w)) : '')]; }), 'connairports', note, function (n) { return n + (n === 1 ? ' connection' : ' connections'); },
            { foot: '<p class="unote" style="margin-top:8px">A connection is a landing followed within 8 hours by a departure from the same airport to somewhere else. Waits run from landing to the next departure: GPS times, or the schedule from your booking emails when GPS ran on past the landing.</p>' });
        };
        var lf = fst.len === 'time' ? [s.longest, s.shortest] : [s.longestKm, s.shortestKm];
        fj.innerHTML = '<div class="ugrid">' +
          card('w8', 'Airports on the map', FS.worldSvg(dots, marks, { crop: crop }) + '<p class="usub">' + s.airportList.length + ' airports visited · ' + rangeTxt(b[0], b[1]) + '</p>') +
          '<div class="ustack">' + card('', 'Flights', '<div class="ubig">' + s.flights + '</div><p class="usub">' + s.connections + ' with a connection under 8 h</p>') + card('', 'Airports', '<div class="ubig">' + s.airportList.length + '</div><p class="usub">' + s.cityList.length + ' cities · ' + s.countryList.length + ' countries</p>' + (showNew && s.newAirports.length ? '<p class="usub"' + FS.tipAttrs('First time at ' + s.newAirports.length + (s.newAirports.length === 1 ? ' airport' : ' airports') + ' in this period, connections included:\n' + codes(s.newAirports) + '\n' + s.newRoutes + ' new ' + (s.newRoutes === 1 ? 'route' : 'routes')) + '>' + s.newAirports.length + ' new · ' + s.newRoutes + ' new ' + (s.newRoutes === 1 ? 'route' : 'routes') + '</p>' : '')) + '</div>' +
          card('w6 uchart', 'Total flights' + seg('chart', [['year', 'Year'], ['month', 'Month'], ['day', 'Weekday']]), FS.columnsHtml(chartRows)) +
          card('w6', 'Flight types', '<div class="urow"><div><div class="umed">' + s.types.domestic + '</div><span>domestic</span></div><span class="sep"></span><div><div class="umed">' + s.types.international + '</div><span>international</span></div><span class="sep"></span><div><div class="umed">' + s.types.longhaul + '</div><span>of them long haul</span></div></div><div style="margin-top:16px">' + FS.barsHtml([['Domestic', s.types.domestic, typeTip('Domestic', 'domestic', 'same country at both ends')], ['International', s.types.international, typeTip('International', 'international')], ['Long haul', s.types.longhaul, typeTip('Long haul', 'longhaul', '6 hours or more')]], { fmt: pct, max: s.flights, splitLast: true }) + '</div><p class="unote" style="margin-top:10px">Domestic and international add up to all flights. Long haul (6 hours or more, gate to gate) is counted within them.</p>') +
          card('w3', 'Flight time', '<div class="ubig">' + s.hours.toFixed(1) + '<small>hours</small></div><p class="usub">Gate to gate · <span class="umed">' + FS.hm(s.avgHours) + '</span> average per flight · ' + (s.hours / 24).toFixed(1) + ' days</p>') +
          card('w3', 'Flight distance', '<div class="ubig">' + mi(s.km) + '<small>miles</small></div><p class="usub">' + n0(s.km) + ' km · ' + n0(s.avgMiles) + ' mi average per flight</p><div class="equal">That’s equal to…<br><b>' + s.earths.toFixed(1) + '×</b>trips around the Earth</div>') +
          card('w6', 'Flight length' + seg('len', [['time', 'Time'], ['dist', 'Distance']]), fcard('Longest flight', lf[0]) + fcard('Shortest flight', lf[1]) + '<p class="unote" style="margin-top:8px">Times are the airline’s scheduled gate-to-gate time when the flight is in your booking emails, with the GPS time beside it (GPS segments can include taxiing, waits on the ground or a connection). Without a schedule the GPS time is used. “Typical” is a usual scheduled time for the distance; * marks a flight where GPS was clearly off or missing and the typical time is used.</p>') +
          list('w4', 'Airports', s.airportList.length, 'total', s.airportList.map(function (r) { return [r[0], r[1], r[0] + ' · ' + apName(r[0]) + '\n' + r[1] + (r[1] === 1 ? ' arrival' : ' arrivals') + ' · ' + share(r[1], arrivals) + ' of arrivals\nConnections under 8 hours not counted' + firstAt(r[0])]; }), 'airports', 'Connections under 8 hours count as one visit') +
          list('w4', 'Routes', s.routeList.length, 'total', s.routeList.map(function (r) { var a = rt[r[0]] || { h: 0, km: 0, typ: 0 }; return [r[0], r[1], r[0] + '\n' + r[1] + (r[1] === 1 ? ' flight' : ' flights') + ' · ' + pct(r[1]) + ' of all flights\nAverage ' + FS.hm(a.h / r[1]) + ' gate to gate (typical ' + FS.hm(a.typ / r[1]) + ')\n' + dst(a.km / r[1]) + ' each']; }), 'routes') +
          list('w4', 'Cities', s.cityList.length, 'visited', s.cityList.map(function (r) { return [r[0], r[1], r[0] + '\n' + r[1] + (r[1] === 1 ? ' arrival' : ' arrivals') + ' · ' + share(r[1], cityVisits) + ' of arrivals']; }), 'cities', 'Connections under 8 hours count as one visit') +
          airlinesCard() + connectionsCard() +
          countriesCard() +
          '</div>';
      }
      fj.addEventListener('click', function (e) {
        var t = e.target.closest('button'); if (!t) return;
        if (t.dataset.chart) fst.chart = t.dataset.chart; else if (t.dataset.len) fst.len = t.dataset.len; else if (t.dataset.cty) fst.cty = t.dataset.cty; else if (t.dataset.all) fst.open[t.dataset.all] = !fst.open[t.dataset.all]; else return;
        renderFlights(period.bounds());
      });
      table.addEventListener('click', function (e) { var bt = e.target.closest('button[data-col]'); if (!bt) return; var c = +bt.dataset.col; sort.dir = sort.col === c ? -sort.dir : -1; sort.col = c; render(); });
      $('[data-csv]').addEventListener('click', function () {
        var b = period.bounds(), D = current.dist || {};
        var head = []; current.head.forEach(function (x, i) { if (D[i]) head.push(x + ' (mi)', x + ' (km)'); else head.push(x); });
        var rows = current.rows.map(function (r) { var o = []; r.forEach(function (x, i) { if (D[i]) o.push(Math.round(x / MI), Math.round(x)); else o.push(x); }); return o; });
        csv([head].concat(rows), 'trips-' + grp.value + '-' + b[0] + '-to-' + b[1] + '.csv');
      });
      $('[data-flightcsv]').addEventListener('click', function () { var b = period.bounds(); csv([['Departure', 'Arrival', 'From', 'To', 'From country', 'To country', 'Miles', 'Km', 'Flight', 'Detected automatically', 'From airport', 'To airport', 'Scheduled departure', 'Scheduled minutes', 'Minutes late', 'GPS minutes', 'Documented, no GPS', 'Other numbers']].concat(flights.filter(function (f) { return inR(f[0].slice(0, 10), b); }).map(function (f) { var x = FS.info(f); return [x.nt ? f[0].slice(0, 10) : f[0], x.doc ? '' : f[1], f[3], f[4], f[5], f[6], Math.round(f[2] / MI), f[2], FS.label(f), f[7] ? 'yes' : '', f[10] || '', f[11] || '', x.sd || '', x.b || '', x.dl || '', x.doc ? '' : Math.round(FS.gpsHours(f) * 60), x.doc ? 'yes' : '', (x.al || []).join(' ')]; })), 'flights-' + b[0] + '-to-' + b[1] + '.csv'); });
      render();
    }).catch(function (e) { fail($('[data-table]'), e); });
  }

  // ---------- shared: day cards, chips, trip cards ----------
  var TS = window.TripsSearch;
  function durTxt(hrs) { return hrs >= 1 ? Math.round(hrs) + ' h' : Math.round(hrs * 60) + ' min'; }
  // Stops for one day. gapMs null: merge consecutive visits to the same place (month view);
  // a number: merge only when the next visit starts within that gap (search results skip the stops in between).
  // keepShort: stops under 15 minutes go to stops.short (rendered hidden behind "Show all"), not dropped.
  // Calendar stops (v[7] = 1) read "Dinner at X" and say they come from the calendar. When the calendar documents a meal,
  // a GPS restaurant stop in the same slot keeps its plain name: the hour-based "Dinner at" would contradict the record.
  function buildStops(vs, places, named, gapMs, keepShort) {
    var stops = [], last = null, shorts = [], calMeal = {};
    vs.forEach(function (v) { var nm = v[7] && namedOf(v, named); if (nm && nm[1] === 'restaurant') calMeal[mealSlot(localTime(v[0], v[5]))] = 1; });
    vs.slice().sort(function (a, b) { return a[0] - b[0]; }).forEach(function (v) {
      var metroName = places[v[4]] ? places[v[4]][1] : 'Unnamed place', t = localTime(v[0], v[5]), nm = namedOf(v, named);
      var plain = nm && !v[7] && nm[1] === 'restaurant' && nm[2] !== 'l' && calMeal[mealSlot(t)];
      var name = nm ? (plain ? nm[0] : stopLabel(nm, t)) : metroName, sub = nm && nm[1] !== 'home' ? metroName : '', hrs = (v[1] - v[0]) / 3600000;
      if (v[7]) { sub = (sub ? sub + ' · ' : '') + 'From your calendar, planned' + (nm && nm[3] ? ' · ' + nm[3] : ''); stops.push({ key: 'c' + v[6], name: name, sub: sub, t: t, hrs: hrs, end: v[1], s: v[0], cal: 1 }); last = null; return; }
      var key = nm ? 'p' + v[6] : name;
      if (hrs < 0.25) { if (keepShort) shorts.push({ key: key, name: name, sub: sub, t: t, hrs: hrs, s: v[0], short: 1, home: !!(nm && nm[1] === 'home') }); return; }
      if (last && last.key === key && (gapMs == null || v[0] - last.end <= gapMs)) { last.hrs += hrs; last.end = v[1]; return; }
      last = { key: key, name: name, sub: sub, t: t, hrs: hrs, end: v[1], s: v[0], home: !!(nm && nm[1] === 'home') }; stops.push(last);
    });
    stops.short = shorts;
    return stops;
  }
  function stopsHtml(stops, hl) {
    var shorts = stops.short || [], all = stops.concat(shorts).sort(function (a, b) { return a.s - b.s; });
    if (!all.length) return '';
    return '<ol class="stops">' + all.map(function (s) { return '<li' + (s.short ? ' class="short"' : s.cal ? ' class="cal"' : '') + '><time>' + s.t + '</time><span>' + hl(s.name) + (s.sub ? ' <small class="where">' + hl(s.sub) + '</small>' : '') + '</span><em>' + durTxt(s.hrs) + '</em></li>'; }).join('') + '</ol>' +
      (shorts.length ? '<button type="button" class="linkbtn" data-allstops>Show all (' + shorts.length + ' short ' + (shorts.length === 1 ? 'stop' : 'stops') + ')</button>' : '');
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-allstops]'); if (!b) return;
    var ol = b.previousElementSibling, on = ol.classList.toggle('all'), n = ol.querySelectorAll('li.short').length;
    b.textContent = on ? 'Hide short stops' : 'Show all (' + n + ' short ' + (n === 1 ? 'stop' : 'stops') + ')';
  });
  // ---------- day geometry and small maps ----------
  var TILE = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  function dayGeo(vs, fl) {
    vs = vs.filter(function (v) { return !v[7]; }); // calendar stops have no GPS position of their own
    var s = Infinity, e = -Infinity;
    vs.forEach(function (v) { if (v[0] < s) s = v[0]; if (v[1] > e) e = v[1]; });
    fl.forEach(function (f) { var a = Date.parse(f[0]), b = Date.parse(f[1]); if (a < s) s = a; if (b > e) e = b; });
    return { pts: vs.map(function (v) { return [v[2], v[3]]; }), fl: fl.map(function (f) { return f[9]; }), s: s, e: e };
  }
  // Draws one day's path, stops and flights into a layer; returns the bounds to frame.
  function drawDay(layer, g, color, strong) {
    var all = g.pts.slice();
    g.fl.forEach(function (c) { L.polyline([[c[0], c[1]], [c[2], c[3]]], { color: '#b87022', weight: strong ? 2.5 : 1.5, opacity: .8, dashArray: '4 4', interactive: false }).addTo(layer); all.push([c[0], c[1]], [c[2], c[3]]); });
    if (isFinite(g.s)) {
      var lo = g.s / 1000 - 600, hi = g.e / 1000 + 600, ys = {}; ys[new Date(g.s).getUTCFullYear()] = 1; ys[new Date(g.e).getUTCFullYear()] = 1;
      Object.keys(ys).forEach(function (y) { load('paths/' + y + '.json').then(function (ps) { ps.forEach(function (p) { if (p[0] < lo || p[0] > hi || p[1].length < 2) return; L.polyline(p[1], { color: color, weight: strong ? 4 : 2, opacity: strong ? .9 : .6, interactive: false }).addTo(layer); }); }).catch(function () {}); });
    }
    g.pts.forEach(function (q) { L.circleMarker(q, { radius: strong ? 7 : 4, color: color, weight: 2, fillColor: '#e6c47f', fillOpacity: 1, interactive: false }).addTo(layer); });
    return all;
  }
  var dayMapIO = null, dayGeos = {};
  function mountDayMaps(root) {
    var els = root.querySelectorAll('[data-daymap]:not([data-mounted])'); if (!els.length || !window.L) return;
    function mount(el) {
      el.dataset.mounted = '1'; var g = dayGeos[el.dataset.daymap]; if (!g) return;
      var m = L.map(el, { zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, tap: false });
      L.tileLayer(TILE, { maxZoom: 16 }).addTo(m);
      var lay = L.layerGroup().addTo(m), all = drawDay(lay, g, isDark() ? '#8cc5a5' : '#285a47', false);
      if (all.length) m.fitBounds(all, { padding: [14, 14], maxZoom: 14 }); else m.setView(VIEW.center, VIEW.zoom);
    }
    if (!('IntersectionObserver' in window)) { els.forEach(mount); return; }
    dayMapIO = dayMapIO || new IntersectionObserver(function (es) { es.forEach(function (en) { if (en.isIntersecting) { dayMapIO.unobserve(en.target); mount(en.target); } }); }, { rootMargin: '200px' });
    els.forEach(function (el) { dayMapIO.observe(el); });
  }
  function dayHtml(day, stops, fl, ctx, link) {
    var kws = ctx.kws || [], hl = function (s) { return TS && kws.length ? TS.highlight(s, kws) : esc(s); };
    var nn = ctx.nightBy[addDays(day, 1)], trip = ctx.trips.find(function (t) { return t.leave <= day && t.back > day; });
    var night = nn ? CATS[nn[1]] + (nn[2] >= 0 && nn[1] !== 'B' ? ' · ' + ctx.places[nn[2]][1] : '') : '';
    return '<article class="day" id="d-' + day + '"><header><h3>' + (link ? '<a href="' + link + '">' + fmt(day) + '</a>' : fmt(day)) + '</h3>' + (trip ? '<a class="tag doc" href="' + ROOT + 'trips/' + trip.id + '/" title="' + esc(trip.title) + '">' + esc(tripLabel(trip)) + '</a>' : '') + (night ? '<span class="night">Night: ' + esc(night) + '</span>' : '') + '</header>' +
      (fl.length ? '<ul class="dayfl">' + fl.map(function (f) { return '<li>✈ ' + hl(f[3]) + ' → ' + hl(f[4]) + (ftime(f) ? ' · ' + ftime(f) : '') + (flabel(f) ? ' · ' + hl(flabel(f)) : '') + '</li>'; }).join('') + '</ul>' : '') +
      (ctx.mapKey ? '<div class="daygrid"><div>' + stopsHtml(stops, hl) + '</div><div class="daymap" data-daymap="' + ctx.mapKey + '" aria-label="Map of the day"></div></div>' : stopsHtml(stops, hl)) + '</article>';
  }
  function focusDay(day) {
    var el = document.getElementById('d-' + day); if (!el) return false; el = el.closest('.day') || el;
    var top = document.querySelector('.top'), y = el.getBoundingClientRect().top + window.pageYOffset - (top ? top.offsetHeight : 0) - 12;
    window.scrollTo(0, Math.max(0, y)); el.classList.add('flash'); setTimeout(function () { el.classList.remove('flash'); }, 2600); return true;
  }
  // Interpretation chips: active ones carry ×, removed ones stay visible (struck through) and click to restore.
  function chipsHtml(filters, x) {
    if (!filters.length) return '';
    return '<span class="qlabel">Showing</span>' + filters.map(function (f) {
      var off = x.indexOf(f.key) >= 0;
      return off ? '<button type="button" class="qchip off" data-restore="' + esc(f.key) + '" title="Add this filter back">' + esc(f.label) + '</button>'
        : '<span class="qchip"><span>' + esc(f.label) + '</span><button type="button" data-remove="' + esc(f.key) + '" aria-label="Remove filter ' + esc(f.label) + '">×</button></span>';
    }).join('');
  }
  function onChips(el, x, done) {
    el.addEventListener('click', function (e) {
      var r = e.target.closest('[data-remove]'), a = e.target.closest('[data-restore]');
      if (r) { x.push(r.dataset.remove); done(); }
      else if (a) { x.splice(x.indexOf(a.dataset.restore), 1); done(); }
    });
  }
  function tripCardHtml(t, href, note) {
    var tag = t.status === 'confirmed' ? '<span class="tag ok">Confirmed</span>' : t.status === 'documented' ? '<span class="tag doc">Documented</span>' : '<span class="tag">Unconfirmed</span>';
    var where = t.purpose || (t.areas.length ? t.areas.join(' · ') : t.countries.join(', '));
    return '<a class="card trip" href="' + href + '"><div class="trip-top">' + tag + (t.org ? '<span class="org">' + esc(t.org) + '</span>' : '') + '</div>' + tripNameHtml(t) + '<p class="when">' + rangeTxt(t.leave, t.back) + ' · ' + (t.nights ? t.nights + (t.nights === 1 ? ' night' : ' nights') : 'day trip') + '</p><p class="where">' + esc(where) + '</p>' + (t.flights ? '<p class="meta">' + t.flights + (t.flights === 1 ? ' flight' : ' flights') + ' · ' + dist(t.km) + '</p>' : '') + (note ? '<p class="meta visited">' + note + '</p>' : '') + '</a>';
  }
  // Places visited on a trip whose names match the query words (shown on the card, highlighted).
  function visitedNote(idx, t, kws) {
    if (!idx || !kws.length) return '';
    var base = TS.norm(t.title + ' ' + t.purpose + ' ' + t.countries.join(' ') + ' ' + t.areas.join(' ')).split(' ');
    if (kws.every(function (k) { return base.some(function (w) { return TS.wordMatch(k, w); }); })) return '';
    var hits = Object.keys(idx.tripNamed[t.id] || {}).map(function (k) { return idx.named[+k]; }).filter(function (n) { return n && n[1] !== 'home' && kws.some(function (k) { return TS.textMatches(k, n[0]); }); });
    if (!hits.length) {
      // matched only through the trip's notes or documented records: show where
      var txt = t.text || '', re = /[A-Za-z0-9\u00C0-\u024F]+/g, m;
      while ((m = re.exec(txt))) if (kws.some(function (k) { return TS.wordMatch(k, TS.norm(m[0])); })) { var a = Math.max(0, m.index - 50), b = Math.min(txt.length, m.index + 70); return 'In your records: ' + (a ? '…' : '') + TS.highlight(txt.slice(a, b), kws) + (b < txt.length ? '…' : ''); }
      return '';
    }
    return 'Visited: ' + hits.slice(0, 3).map(function (n) { return TS.highlight(n[0], kws); }).join(' · ') + (hits.length > 3 ? ' · +' + (hits.length - 3) : '');
  }
  function flightLi(f, kws) {
    var hl = function (s) { return kws.length ? TS.highlight(s, kws) : esc(s); }, day = f[0].slice(0, 10);
    return '<li><strong>' + hl(f[3]) + ' → ' + hl(f[4]) + '</strong><span><a href="' + ROOT + 'journal/#m=' + day.slice(0, 7) + '&d=' + day + '">' + fmt(day) + '</a>' + (ftime(f) ? ' · ' + ftime(f) : '') + (flabel(f) ? ' · ' + hl(flabel(f)) : '') + ' · ' + dist(f[2]) + (f[7] ? ' · detected' : '') + (f[12] && f[12].doc ? ' · documented' : '') + '</span></li>';
  }
  function searchData() {
    return Promise.all([load('meta.json'), load('places.json'), load('visits.json'), load('nights.json'), load('flights.json'), load('trips.json'), loadNamed(), loadCalendar()]).then(function (d) {
      var m = TS.withCalendar(d[2], d[6], d[7]); d[2] = m.visits; d[6] = m.named; return d;
    });
  }

  // ---------- search page ----------
  function searchPage() {
    var params = new URLSearchParams(location.search), q = (params.get('q') || '').trim();
    var x = (params.get('x') || '').split(',').filter(Boolean), input = $('[data-sq]'), out = $('[data-results]'), chipsEl = $('[data-chips]'), countEl = $('[data-scount]');
    input.value = q;
    if (!q) { input.focus(); return; }
    $('[data-examples]').hidden = true;
    document.title = q + ' · Search · Trips';
    out.innerHTML = '<p class="hint">Searching…</p>';
    searchData().then(function (d) {
      var meta = d[0], places = d[1], visits = d[2], nights = d[3], flights = d[4], trips = d[5], named = d[6];
      var idx = TS.createIndex({ meta: meta, places: places, visits: visits, named: named, trips: trips, flights: flights });
      var parsed = TS.parse(q, idx, new Date()), shown = 30;
      var nightBy = {}; nights.forEach(function (n) { nightBy[n[0]] = n; });
      function go() { var u = '?q=' + encodeURIComponent(q) + (x.length ? '&x=' + encodeURIComponent(x.join(',')) : ''); try { history.replaceState(null, '', u); } catch (e) {} render(); }
      onChips(chipsEl, x, go);
      out.addEventListener('click', function (e) { if (e.target.closest('[data-more]')) { shown += 30; render(); } });
      function render() {
        chipsEl.innerHTML = chipsHtml(parsed.filters, x);
        var active = parsed.filters.filter(function (f) { return x.indexOf(f.key) < 0; });
        if (!active.length) { countEl.textContent = ''; out.innerHTML = '<p class="hint">' + (parsed.filters.length ? 'Every filter is off. Click one above to add it back.' : 'Nothing to search for in that question. Try a place, a city, a month or a name.') + '</p>'; return; }
        var r = TS.run(idx, active, { namedOnly: true, skipHome: true, minMinutes: 0 }), kws = r.compiled.kws;
        var ctx = { places: places, nightBy: nightBy, trips: trips, kws: kws }, html = '';
        var jl = ROOT + 'journal/#q=' + encodeURIComponent(q) + (x.length ? '&x=' + encodeURIComponent(x.join(',')) : '');
        var parts = [];
        if (r.visits) parts.push(n0(r.visits) + (r.visits === 1 ? ' place visit' : ' place visits') + ' on ' + n0(r.dayList.length) + (r.dayList.length === 1 ? ' day' : ' days'));
        if (r.trips.length) parts.push(r.trips.length + (r.trips.length === 1 ? ' trip' : ' trips'));
        if (r.flights.length) parts.push(r.flights.length + (r.flights.length === 1 ? ' flight' : ' flights'));
        countEl.innerHTML = parts.length ? esc(parts.join(' · ')) + (r.visits ? ' · <a href="' + jl + '">Open in the Journal</a>' : '') : '';
        if (r.dayList.length) html += '<section class="sres"><h2>Places</h2>' + r.dayList.slice(0, shown).map(function (day) {
          return dayHtml(day, buildStops(r.days[day].map(function (i) { return visits[i]; }), places, named, 1800e3), [], ctx, ROOT + 'journal/#m=' + day.slice(0, 7) + '&d=' + day);
        }).join('') + (r.dayList.length > shown ? '<button type="button" class="btn ghost more" data-more>Show more days (' + n0(r.dayList.length - shown) + ' left)</button>' : '') + '</section>';
        if (r.trips.length) html += '<section class="sres"><h2>Trips</h2><div class="grid">' + r.trips.map(function (t) { return tripCardHtml(t, ROOT + 'trips/' + t.id + '/', visitedNote(idx, t, kws)); }).join('') + '</div></section>';
        if (r.flights.length) html += '<section class="sres"><h2>Flights</h2><div class="block"><ul class="flights">' + r.flights.slice(0, 100).map(function (f) { return flightLi(f, kws); }).join('') + '</ul></div></section>';
        out.innerHTML = html || '<p class="hint">Nothing matches. Remove a filter above or try fewer words.</p>';
      }
      render();
    }).catch(function (e) { fail(out, e); });
  }

  // ---------- journal ----------
  function journalPage() {
    searchData().then(function (d) {
      var meta = d[0], places = d[1], visits = d[2], nights = d[3], flights = d[4], trips = d[5], named = d[6];
      var sel = $('[data-month]'), months = [], daysEl = $('[data-days]');
      var have = {}; visits.forEach(function (v) { have[localDay(v[0], v[5]).slice(0, 7)] = 1; });
      Object.keys(have).sort().reverse().forEach(function (m) { months.push(m); });
      sel.innerHTML = months.map(function (m) { return '<option value="' + m + '">' + MON[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4) + '</option>'; }).join('');
      var nightBy = {}; nights.forEach(function (n) { nightBy[n[0]] = n; });
      var ctx = { places: places, nightBy: nightBy, trips: trips, kws: [] };
      // search state
      var idx = null; function getIdx() { return idx || (idx = TS.createIndex({ meta: meta, places: places, visits: visits, named: named, trips: trips, flights: flights })); }
      var F = {}; document.querySelectorAll('[data-f]').forEach(function (el) { F[el.dataset.f] = el; });
      var jq = $('[data-jq]'), chipsEl = $('[data-chips]'), countEl = $('[data-jcount]'), clearBtn = $('[data-jclear]'), det = $('[data-jfilters]'), gotoEl = $('[data-goto]');
      var used = {}; visits.forEach(function (v) { if (v[4] >= 0) used[v[4]] = 1; });
      var cities = {}, countries = {}, codeOf = {};
      Object.keys(used).forEach(function (i) { var p = places[i]; cities[p[1]] = p[1] + ', ' + p[4]; countries[p[4]] = 1; codeOf[p[4]] = p[3]; });
      var opt = function (v, l) { return '<option value="' + esc(v) + '">' + esc(l) + '</option>'; };
      F.city.innerHTML += Object.keys(cities).sort(function (a, b) { return a.localeCompare(b); }).map(function (c) { return opt(c, cities[c]); }).join('');
      F.country.innerHTML += Object.keys(countries).sort().map(function (c) { return opt(c, c); }).join('');
      F.type.innerHTML += Object.keys(TS.CAT_LABEL).filter(function (k) { return k !== 'home'; }).sort(function (a, b) { return TS.CAT_LABEL[a].localeCompare(TS.CAT_LABEL[b]); }).map(function (k) { return opt(k, TS.CAT_LABEL[k]); }).join('');
      F.trip.innerHTML += trips.filter(function (t) { return !t.historical; }).map(function (t) { return opt(t.id, t.title + ' · ' + MON[+t.leave.slice(5, 7) - 1] + ' ' + t.leave.slice(0, 4)); }).join('');
      F.from.min = F.to.min = gotoEl.min = meta.firstDate; F.from.max = F.to.max = gotoEl.max = meta.dataThrough;
      var x = [], shown = 40;
      var h = hashGet();
      jq.value = h.q || ''; Object.keys(F).forEach(function (k) { F[k].value = h[k] || ''; }); x = (h.x || '').split(',').filter(Boolean);
      if (Object.keys(F).some(function (k) { return F[k].value; })) det.open = true;
      if (h.m && have[h.m]) sel.value = h.m; else if (h.d && have[h.d.slice(0, 7)]) sel.value = h.d.slice(0, 7);
      function searching() { return !!jq.value.trim() || Object.keys(F).some(function (k) { return F[k].value; }); }
      function panelFilters() {
        var out = [];
        if (F.from.value || F.to.value) out.push({ type: 'date', from: F.from.value || meta.firstDate, to: F.to.value || meta.dataThrough });
        if (F.city.value) out.push({ type: 'place', level: 'metro', value: F.city.value, group: 'city' });
        if (F.country.value) out.push({ type: 'place', level: 'country', value: F.country.value, code: codeOf[F.country.value], group: 'country' });
        if (F.type.value) out.push({ type: 'cat', cat: F.type.value });
        if (F.trip.value) { var t = trips.find(function (t) { return t.id === F.trip.value; }); if (t) out.push({ type: 'date', from: t.leave, to: t.back }); }
        if (F.org.value) out.push({ type: 'org', org: F.org.value });
        if (F.tod.value) out.push({ type: 'hours', h: F.tod.value.split('-').map(Number) });
        return out;
      }
      function render() { if (searching()) renderSearch(); else renderMonth(); }
      function renderMonth() {
        clearBtn.hidden = true; chipsEl.innerHTML = ''; countEl.textContent = ''; ctx.kws = [];
        var m = sel.value; hashSet({ m: m });
        var days = {};
        visits.forEach(function (v) { var day = localDay(v[0], v[5]); if (day.slice(0, 7) !== m) return; (days[day] = days[day] || []).push(v); });
        flights.forEach(function (f) { var day = f[0].slice(0, 10); if (day.slice(0, 7) === m) days[day] = days[day] || []; });
        // Whole days at home (every stop is Home, no flight, night at home) collapse into one line per run.
        var items = [];
        Object.keys(days).sort().reverse().forEach(function (day) {
          var fl = flights.filter(function (f) { return f[0].slice(0, 10) === day; }), st = buildStops(days[day], places, named, null, true);
          var nn = nightBy[addDays(day, 1)], home = !fl.length && st.length && st.every(function (x) { return x.home; }) && (!nn || nn[1] === 'B');
          var prev = items[items.length - 1];
          if (home && prev && prev.home && prev.from === addDays(day, 1)) { prev.from = day; prev.days.push(day); return; }
          if (home) { items.push({ home: 1, from: day, to: day, days: [day] }); return; }
          var away = fl.length || days[day].some(function (v) { return km([v[2], v[3]], homeOf(day, meta)) > 30; });
          if (away) dayGeos[day] = dayGeo(days[day], fl);
          items.push({ day: day, st: st, fl: fl, away: away });
        });
        daysEl.innerHTML = items.map(function (it) {
          if (it.home) return '<article class="day homerun">' + it.days.map(function (d) { return '<span class="anchor" id="d-' + d + '"></span>'; }).join('') + '<h3>' + spanTxt(it.from, it.to) + '</h3><span class="night">Home' + (it.days.length > 1 ? ' · ' + it.days.length + ' days' : '') + '</span></article>';
          ctx.mapKey = it.away ? it.day : '';
          var h = dayHtml(it.day, it.st, it.fl, ctx); ctx.mapKey = ''; return h;
        }).join('') || '<p class="hint">No records this month.</p>';
        mountDayMaps(daysEl);
      }
      function renderSearch() {
        clearBtn.hidden = false;
        var q = jq.value.trim(), ix = getIdx(), parsed = q ? TS.parse(q, ix, new Date()) : { filters: [] };
        var st = { q: q, x: x.join(',') }; Object.keys(F).forEach(function (k) { st[k] = F[k].value; }); hashSet(st);
        chipsEl.innerHTML = chipsHtml(parsed.filters, x);
        var active = parsed.filters.filter(function (f) { return x.indexOf(f.key) < 0; }).concat(panelFilters());
        if (!active.length) { countEl.textContent = ''; daysEl.innerHTML = '<p class="hint">Every filter is off. Add one back above, or Clear to return to the month view.</p>'; return; }
        var r = TS.run(ix, active, { minMinutes: 15 }); ctx.kws = r.compiled.kws;
        var fByDay = {}; r.flights.forEach(function (f) { var k = f[0].slice(0, 10); (fByDay[k] = fByDay[k] || []).push(f); });
        var keys = r.dayList.slice(); Object.keys(fByDay).forEach(function (k) { if (!r.days[k]) keys.push(k); }); keys.sort().reverse();
        countEl.textContent = n0(r.visits) + (r.visits === 1 ? ' stop' : ' stops') + ' on ' + n0(keys.length) + (keys.length === 1 ? ' day' : ' days') + (r.flights.length ? ' · ' + r.flights.length + (r.flights.length === 1 ? ' flight' : ' flights') : '');
        daysEl.innerHTML = keys.slice(0, shown).map(function (day) {
          return dayHtml(day, buildStops((r.days[day] || []).map(function (i) { return visits[i]; }), places, named, 1800e3), fByDay[day] || [], ctx, '#m=' + day.slice(0, 7) + '&d=' + day);
        }).join('') + (keys.length > shown ? '<button type="button" class="btn ghost more" data-more>Show more days (' + n0(keys.length - shown) + ' left)</button>' : '') || '<p class="hint">Nothing matches. Remove a filter or Clear.</p>';
      }
      function clearSearch() { jq.value = ''; Object.keys(F).forEach(function (k) { F[k].value = ''; }); x.length = 0; shown = 40; }
      function gotoDay(day) {
        clearSearch();
        var m = day.slice(0, 7);
        if (!have[m]) { var near = months.filter(function (k) { return k <= m; })[0] || months[months.length - 1]; m = near; }
        sel.value = m; renderMonth();
        if (!focusDay(day)) window.scrollTo(0, 0);
      }
      $('[data-jsearch]').addEventListener('submit', function (e) { e.preventDefault(); x.length = 0; shown = 40; render(); });
      Object.keys(F).forEach(function (k) { F[k].addEventListener('change', function () { shown = 40; render(); }); });
      var s22 = $('[data-since]'); if (s22) s22.addEventListener('click', function () { F.from.value = s22.dataset.since; shown = 40; render(); });
      clearBtn.addEventListener('click', function () { clearSearch(); renderMonth(); });
      onChips(chipsEl, x, function () { render(); });
      daysEl.addEventListener('click', function (e) {
        if (e.target.closest('[data-more]')) { shown += 40; render(); return; }
        var a = e.target.closest('h3 a'); if (a && searching()) { e.preventDefault(); var day = a.getAttribute('href').split('&d=')[1]; gotoDay(day); }
      });
      gotoEl.addEventListener('change', function () { if (gotoEl.value) gotoDay(gotoEl.value); });
      sel.addEventListener('change', function () { clearSearch(); renderMonth(); });
      $('[data-prev]').addEventListener('click', function () { if (sel.selectedIndex < months.length - 1) { clearSearch(); sel.selectedIndex++; renderMonth(); } });
      $('[data-next]').addEventListener('click', function () { if (sel.selectedIndex > 0) { clearSearch(); sel.selectedIndex--; renderMonth(); } });
      window.addEventListener('hashchange', function () { var hh = hashGet(); if (hh.d && !hh.q) gotoDay(hh.d); });
      render();
      if (h.d && !searching()) focusDay(h.d);
    }).catch(function (e) { fail($('[data-days]'), e); });
  }

  // ---------- trip page: map + day by day ----------
  function tripPage() {
    var el = $('#map'), map = null, hl = null, green = isDark() ? '#8cc5a5' : '#285a47', frame = null;
    if (el && window.L) {
      var d = JSON.parse(el.dataset.trip);
      map = L.map(el, { scrollWheelZoom: false }); map.on('click', function () { map.scrollWheelZoom.enable(); }); map.on('mouseout', function () { map.scrollWheelZoom.disable(); });
      L.tileLayer(TILE, { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
      var base = L.layerGroup().addTo(map), all = [];
      if (d.path.length) { L.polyline(d.path, { color: green, weight: 3, opacity: .7 }).addTo(base); all = all.concat(d.path); }
      d.visits.forEach(function (v) { L.circleMarker([v[0], v[1]], { radius: 5, color: green, fillColor: '#e6c47f', fillOpacity: .9, weight: 2 }).bindTooltip(esc(v[2]) + ' · ' + v[3]).addTo(base); all.push([v[0], v[1]]); });
      var focus = d.visits.filter(function (v) { return v[4]; }).map(function (v) { return [v[0], v[1]]; });
      frame = focus.length ? focus : all;
      if (frame.length) map.fitBounds(frame, { padding: [24, 24], maxZoom: 13 }); else map.setView(VIEW.center, VIEW.zoom);
      hl = L.layerGroup().addTo(map);
      map._base = base;
    }
    var box = $('[data-dbd]'); if (!box) return;
    var cfg = JSON.parse(box.dataset.dbd);
    Promise.all([load('places.json'), load('visits.json'), load('flights.json'), loadNamed(), loadCalendar()]).then(function (dd) {
      var places = dd[0], flights = dd[2], cm = TS ? TS.withCalendar(dd[1], dd[3], dd[4]) : { visits: dd[1], named: dd[3] }, visits = cm.visits, named = cm.named;
      var lo = Date.parse(cfg.leave + 'T00:00:00Z') - 14 * 3600e3, hi = Date.parse(cfg.back + 'T23:59:59Z') + 14 * 3600e3, byDay = {}, days = [];
      for (var x = cfg.leave; x <= cfg.back; x = addDays(x, 1)) { days.push(x); byDay[x] = []; }
      visits.forEach(function (v) { if (v[1] < lo || v[0] > hi) return; var k = localDay(v[0], v[5]); if (byDay[k]) byDay[k].push(v); });
      box.innerHTML = days.map(function (day, i) {
        var vs = byDay[day], fl = flights.filter(function (f) { return f[0].slice(0, 10) === day; }), st = buildStops(vs, places, named, null, true);
        dayGeos['t' + day] = dayGeo(vs, fl);
        var cities = []; st.forEach(function (s) { var c = s.home ? 'Home' : (s.sub || s.name); if (cities.indexOf(c) < 0) cities.push(c); });
        var nn = cfg.nights[addDays(day, 1)];
        var syn = fl.length ? '✈ ' + fl.map(function (f) { return f[3] + ' → ' + f[4]; }).join(', ') : cities.slice(0, 3).join(' · ');
        return '<details class="dday" data-day="' + day + '"><summary><span class="dn">Day ' + (i + 1) + '</span><span class="dd">' + wday(day) + ', ' + fmtShort(day) + '</span><span class="ds">' + esc(syn || 'No records') + '</span></summary><div class="dbody">' +
          (fl.length ? '<ul class="dayfl">' + fl.map(function (f) { return '<li>✈ ' + esc(f[3]) + ' → ' + esc(f[4]) + (ftime(f) ? ' · ' + ftime(f) : '') + (flabel(f) ? ' · ' + esc(flabel(f)) : '') + ' · ' + dist(f[2]) + '</li>'; }).join('') + '</ul>' : '') +
          (stopsHtml(st, esc) || '<p class="hint">No stops recorded.</p>') +
          (nn ? '<p class="dnight">Night: ' + (nn[1] ? '<strong>' + esc(nn[1]) + '</strong>' + (nn[0] ? ' · ' + esc(nn[0]) : '') : esc(nn[0] || '—')) + (nn[3] ? ' <span class="inf">' + esc(nn[3]) + '</span>' : '') + '</p>' : '') +
          '<p class="dlinks"><a href="' + ROOT + 'journal/#m=' + day.slice(0, 7) + '&d=' + day + '">Open in the Journal</a>' + (map ? ' · <button type="button" class="linkbtn" data-showmap>Show on map</button>' : '') + '</p></div></details>';
      }).join('');
      box.addEventListener('toggle', function (e) {
        var det = e.target; if (!det.matches || !det.matches('details.dday') || !map) return;
        if (det.open) { box.querySelectorAll('details.dday[open]').forEach(function (o) { if (o !== det) o.open = false; }); highlight(det.dataset.day); }
        else if (!box.querySelector('details.dday[open]')) highlight(null);
      }, true);
      box.addEventListener('click', function (e) { if (e.target.closest('[data-showmap]')) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
      function highlight(day) {
        hl.clearLayers();
        map._base.eachLayer(function (l) { if (l.setStyle) l.setStyle({ opacity: day ? .25 : (l instanceof L.CircleMarker ? 1 : .7), fillOpacity: day ? .25 : .9 }); });
        if (!day) { if (frame && frame.length) map.fitBounds(frame, { padding: [24, 24], maxZoom: 13 }); return; }
        var pts = drawDay(hl, dayGeos['t' + day], '#b87022', true);
        if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 14 });
      }
    }).catch(function (e) { fail(box, e); });
  }

  // ---------- review page: answers in localStorage, downloaded as JSON ----------
  function reviewPage() {
    var box = $('[data-review]'); if (!box) return;
    var KEY = 'trips-review-answers', st = {}, ok = true;
    try { st = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; localStorage.setItem(KEY + '-test', '1'); localStorage.removeItem(KEY + '-test'); } catch (e) { ok = false; }
    if (!ok) { var n = $('[data-rnote]'); n.hidden = false; n.textContent = 'This browser is not saving answers (private window?). Download them before you leave the page.'; }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }
    var els = box.querySelectorAll('[data-id]');
    function paint(el) {
      var a = st[el.dataset.id] || {};
      el.querySelectorAll('[data-ans]').forEach(function (b) { b.setAttribute('aria-pressed', String(a.a === b.dataset.ans)); });
      el.classList.toggle('answered', !!a.a); var ta = el.querySelector('textarea'); if (ta !== document.activeElement) ta.value = a.t || '';
    }
    function progress() {
      var done = 0; els.forEach(function (el) { if ((st[el.dataset.id] || {}).a) done++; });
      $('[data-progress]').textContent = done + ' of ' + els.length + ' answered';
      box.querySelectorAll('[data-sec]').forEach(function (sec) { var its = sec.querySelectorAll('[data-id]'), d = 0; its.forEach(function (el) { if ((st[el.dataset.id] || {}).a) d++; }); sec.querySelector('[data-count]').textContent = d + ' of ' + its.length; });
    }
    els.forEach(paint); progress();
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-ans]'); if (!b) return;
      var el = b.closest('[data-id]'), id = el.dataset.id, a = st[id] || (st[id] = {});
      a.a = a.a === b.dataset.ans ? '' : b.dataset.ans; a.at = new Date().toISOString();
      if (!a.a && !a.t) delete st[id];
      save(); paint(el); progress();
      if (a.a === 'no') el.querySelector('textarea').focus();
    });
    box.addEventListener('input', function (e) {
      var ta = e.target.closest('textarea'); if (!ta) return;
      var id = ta.closest('[data-id]').dataset.id, a = st[id] || (st[id] = {});
      a.t = ta.value; a.at = new Date().toISOString(); if (!a.a && !a.t) delete st[id]; save();
    });
    $('[data-onlyopen]').addEventListener('change', function () { box.classList.toggle('only-open', this.checked); if (this.checked) box.querySelectorAll('details.rsec').forEach(function (d) { d.open = true; }); });
    var answersFormat = 'timeline-trips-review-answers';
    load('meta.json').then(function (m) { if (m.answersFormat) answersFormat = m.answersFormat; }, function () {});
    $('[data-download]').addEventListener('click', function () {
      var answers = Object.keys(st).filter(function (k) { return st[k].a || st[k].t; }).map(function (k) { return { id: k, answer: st[k].a || '', what: st[k].t || '', at: st[k].at || '' }; });
      if (!answers.length) { alert('No answers yet.'); return; }
      var out = { format: answersFormat, version: 1, exportedAt: new Date().toISOString(), dataThrough: box.dataset.through, workbook: box.dataset.workbook, answers: answers };
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
      a.download = 'trips-review-answers-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(a); a.click(); a.remove();
    });
    $('[data-clear]').addEventListener('click', function () { if (!confirm('Clear every answer saved in this browser? Download them first if you need them.')) return; st = {}; save(); els.forEach(paint); progress(); });
  }

  // ---------- year in review: Cards and Story, chosen per view ----------
  function yearPage() {
    var root = $('[data-yir]'), FS = window.FlightStats, KEY = 'trips-yir-style';
    Promise.all([load('meta.json'), load('places.json'), load('nights.json'), load('trips.json'), load('flights.json'), load('visits.json'), loadNamed(), load('airports.json'), fetch(ROOT + 'assets/worlddots.json').then(function (r) { return r.json(); })]).then(function (d) {
      var meta = d[0], places = d[1], nights = d[2], trips = d[3], flights = d[4], visits = d[5], named = d[6], airports = d[7], dots = d[8];
      var q = new URLSearchParams(location.search), years = [];
      for (var y = +meta.dataThrough.slice(0, 4); y >= +meta.firstDate.slice(0, 4); y--) years.push(String(y));
      var Y = q.get('y') && (years.indexOf(q.get('y')) >= 0 || q.get('y') === 'all') ? q.get('y') : String(+meta.dataThrough.slice(0, 4) - (meta.dataThrough.slice(5) < '12-15' ? 1 : 0));
      var style = q.get('s'); if (style !== 'cards' && style !== 'story') { try { style = localStorage.getItem(KEY); } catch (e) {} } if (style !== 'cards' && style !== 'story') style = 'story';
      var firstSeen = {}; nights.forEach(function (n) { if (!AWAY[n[1]] || n[2] < 0) return; var c = places[n[2]][4]; if (!firstSeen[c] || n[0] < firstSeen[c]) firstSeen[c] = n[0]; });
      function compute(y) {
        var from = y === 'all' ? '0000-01-01' : y + '-01-01', to = y === 'all' ? '9999-12-31' : y + '-12-31';
        var away = nights.filter(function (n) { return n[0] >= from && n[0] <= to && AWAY[n[1]]; });
        var cities = {}, countries = {}, months = MON.map(function (m) { return [m.slice(0, 1), 0]; }), byYear = {};
        away.forEach(function (n) { months[+n[0].slice(5, 7) - 1][1]++; byYear[n[0].slice(0, 4)] = (byYear[n[0].slice(0, 4)] || 0) + 1; if (n[2] < 0) return; var p = places[n[2]]; cities[p[1] + ', ' + p[4]] = (cities[p[1] + ', ' + p[4]] || 0) + 1; countries[p[4]] = (countries[p[4]] || 0) + 1; });
        var ts = trips.filter(function (t) { return t.leave >= from && t.leave <= to; });
        var fav = {}, hotels = {};
        visits.forEach(function (v) { var nm = namedOf(v, named); if (!nm || nm[2] === 'l') return; var day = localDay(v[0], v[5]); if (day < from || day > to) return; if (nm[1] === 'restaurant' || nm[1] === 'cafe' || nm[1] === 'bar') fav[nm[0]] = (fav[nm[0]] || 0) + 1; if (nm[1] === 'lodging') hotels[nm[0]] = 1; });
        var srt = function (o) { return Object.keys(o).map(function (k) { return [k, o[k]]; }).sort(function (a, b) { return b[1] - a[1] || a[0].localeCompare(b[0]); }); };
        return { away: away.length, abroad: away.filter(function (n) { return n[1] === 'F'; }).length, cities: srt(cities), countries: srt(countries), months: months, byYear: Object.keys(byYear).sort().map(function (k) { return ['’' + k.slice(2), byYear[k]]; }),
          trips: ts, longest: ts.slice().sort(function (a, b) { return b.nights - a.nights; })[0], fs: FS.compute(flights, from, to, airports, {}), fav: srt(fav), hotels: Object.keys(hotels).length,
          newC: y === 'all' ? [] : Object.keys(countries).filter(function (c) { return firstSeen[c] >= from && firstSeen[c] <= to; }) };
      }
      var chips = $('[data-ychips]'), sbox = $('[data-ystyle]');
      function go() { try { history.replaceState(null, '', '?y=' + Y + '&s=' + style); } catch (e) {} render(); }
      chips.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) { Y = b.dataset.y; go(); } });
      sbox.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; style = b.dataset.s; try { localStorage.setItem(KEY, style); } catch (er) {} go(); });
      function tripLink(t) { return '<a class="tripcard" href="' + ROOT + 'trips/' + t.id + '/"><h3>' + esc(t.short || t.title) + '</h3><p class="when">' + rangeTxt(t.leave, t.back) + ' · ' + t.nights + ' nights</p><p class="where">' + esc(t.purpose || t.countries.join(', ')) + '</p></a>'; }
      function render() {
        chips.innerHTML = years.concat(['all']).map(function (y) { return '<button type="button" data-y="' + y + '" aria-pressed="' + (y === Y) + '">' + (y === 'all' ? 'All time' : y) + '</button>'; }).join('');
        sbox.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.s === style)); });
        var r = compute(Y), label = Y === 'all' ? 'All time' : Y;
        document.title = label + ' in review · Trips';
        var marks = r.cities.map(function (c) { var p = places.find(function (p) { return p[1] + ', ' + p[4] === c[0]; }); return p ? [p[5], p[6], c[1]] : null; }).filter(Boolean);
        var crop = marks.length ? cropFor(marks) : null;
        var map = FS.worldSvg(dots, marks, { crop: crop, label: 'Cities slept in' });
        var gap = meta.gap && meta.gapNote && Y !== 'all' && Y >= meta.gap[0].slice(0, 4) && Y <= meta.gap[1].slice(0, 4) ? '<p class="hint">' + esc(meta.gapNote) + '</p>' : '';
        var lt = r.longest, chart = Y === 'all' ? r.byYear : r.months;
        if (!r.away && !r.fs.flights) { root.innerHTML = gap + '<p class="hint">Nothing recorded in ' + esc(label) + '.</p>'; return; }
        if (style === 'cards') {
          var card = function (cls, l, b) { return '<section class="ucard ' + cls + '"><h2>' + l + '</h2>' + b + '</section>'; };
          root.innerHTML = '<h1 class="yirh">' + esc(label) + ' in review</h1>' + gap + '<div class="ugrid">' +
            card('w3', 'Nights away', '<div class="ubig">' + r.away + '</div><p class="usub">' + r.abroad + ' abroad</p>') +
            card('w3', 'Trips', '<div class="ubig">' + r.trips.length + '</div><p class="usub">' + r.hotels + ' hotels with a name</p>') +
            card('w3', 'Countries', '<div class="ubig">' + r.countries.length + '</div><p class="usub">' + (r.newC.length ? r.newC.length + ' new: ' + esc(r.newC.join(', ')) : r.cities.length + ' cities') + '</p>') +
            card('w3', 'Flown', '<div class="ubig">' + n0(r.fs.miles) + '<small>mi</small></div><p class="usub">' + r.fs.flights + ' flights · ' + r.fs.earths.toFixed(1) + '× around the Earth</p>') +
            card('w8', 'Where you slept', map) + card('w4', 'Top cities', FS.barsHtml(r.cities.slice(0, 7), { compact: true })) +
            card('w6', Y === 'all' ? 'Nights away by year' : 'Nights away by month', FS.columnsHtml(chart)) +
            card('w6', 'Longest trip', lt ? tripLink(lt) : '<p class="usub">No trips.</p>') +
            card('w6', 'Favorite tables', r.fav.length ? FS.barsHtml(r.fav.slice(0, 5), { compact: true }) : '<p class="usub">No named restaurants.</p>') +
            card('w6', 'Countries', FS.barsHtml(r.countries.slice(0, 6), { compact: true, fmt: function (n) { return n + (n === 1 ? ' night' : ' nights'); } })) + '</div>';
        } else {
          var top = r.cities[0], busiest = r.months.slice().sort(function (a, b) { return b[1] - a[1]; })[0];
          root.innerHTML = '<div class="story"><div class="yr">' + esc(label) + '</div>' + gap +
            '<p class="intro">You spent <b>' + r.away + ' nights</b> away from home on <b>' + r.trips.length + (r.trips.length === 1 ? ' trip' : ' trips') + '</b>, slept in <b>' + r.countries.length + (r.countries.length === 1 ? ' country' : ' countries') + '</b> and flew <b>' + n0(r.fs.miles) + ' miles</b>, ' + r.fs.earths.toFixed(1) + ' times around the Earth.</p>' +
            '<section><h2>Where you slept</h2>' + map + '</section>' +
            (top ? '<section class="two"><div><h2>Most nights</h2><p class="say">' + esc(top[0].split(',')[0]) + ', ' + top[1] + ' nights.</p>' + FS.barsHtml(r.cities.slice(1, 6), { compact: true }) + '</div><div><h2>' + (Y === 'all' ? 'By year' : 'By month') + '</h2><p class="say">' + (Y === 'all' ? 'Every year on record.' : 'Busiest: ' + MON[r.months.indexOf(busiest)] + ', ' + busiest[1] + ' nights.') + '</p>' + FS.columnsHtml(chart) + '</div></section>' : '') +
            (lt ? '<section><h2>The longest trip</h2>' + tripLink(lt) + '</section>' : '') +
            (r.newC.length ? '<section><h2>New on the map</h2><p class="say">First nights ever in ' + esc(r.newC.join(' and ')) + '.</p></section>' : '') +
            '<section class="two"><div><h2>In the air</h2><p class="say">' + r.fs.flights + ' flights, ' + r.fs.hours.toFixed(0) + ' hours.</p><p class="usub">' + (r.fs.longest ? 'Longest: ' + esc(r.fs.longest[10] + '–' + r.fs.longest[11]) + ', ' + FS.hm(FS.hours(r.fs.longest)) : '') + '</p></div><div><h2>Favorite tables</h2><div class="pillset">' + (r.fav.slice(0, 6).map(function (f) { return '<span>' + esc(f[0]) + ' · ' + f[1] + '</span>'; }).join('') || '<span>None named</span>') + '</div></div></section></div>';
        }
      }
      render();
    }).catch(function (e) { fail(root, e); });
  }

  ({ year: yearPage, review: reviewPage, map: mapPage, trips: tripsPage, stats: statsPage, journal: journalPage, search: searchPage, trip: tripPage }[PAGE] || function () {})();
})();
