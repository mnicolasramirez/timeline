# timeline

A private travel archive built from your Google Timeline exports. It works out where you slept every night, groups the nights away from home into trips, finds your flights, and turns it all into a small static website: a map, trips, statistics, a searchable journal and a year in review. The site is read-only and served by a Cloudflare Worker behind Cloudflare Access, so only you can open it. It runs on Cloudflare's free tier.

<table>
  <tr>
    <td><img src="docs/screenshots/map.jpg" width="270" alt="The map page"></td>
    <td><img src="docs/screenshots/trips.jpg" width="270" alt="The trips page"></td>
    <td><img src="docs/screenshots/statistics.jpg" width="270" alt="The statistics page"></td>
  </tr>
  <tr><td align="center">Map</td><td align="center">Trips</td><td align="center">Statistics</td></tr>
</table>

The person in the screenshots, Riley Morgan, is fictional, and so is every place visit: they come from a synthetic export made by [`demo/make-demo-export.py`](demo/make-demo-export.py).

## No personal data in this repository

This repository is code only. It holds no one's location history, no real trips, homes, places, dates, employers, accounts or ids, including the author's: the author's own archive runs from the same code with a private config and data that never enter git.

- Everything personal lives in a config file and a data folder **outside** the repository (see [How it is organised](#how-it-is-organised)). The code has neutral defaults; the only filled-in config is the demo's.
- The demo person, "Example Co.", the demo's documented trips and named places are fictional. Its places are city-level points chosen for the demo, with no addresses.
- The `.gitignore` ignores everything except the code folders, so an export, a work folder or a built site cannot be committed by mistake.
- Before every release: a secrets scan, a search of every tracked file for the author's own values (kept outside the repository), independent reviews of content, history and metadata, images re-encoded without metadata, and commit dates recorded in UTC.

If you find anything that looks like real personal data, please report it privately (see [SECURITY.md](SECURITY.md)).

## What it does

- **Nights, by one rule.** A night counts where you were at 03:00 local time, inside a Google visit. Each night is *home*, *home country, away*, *abroad*, *in the air* or *unknown*.
- **Home is not a trip, and home can move.** You list your home bases with dates in the config (`homes`). Nights within 25 km of the home of that time count as home and stay out of the nights-away totals. After a move, the old city becomes a destination like any other: the same Auckland night is *abroad* while you live in Melbourne and *home country, away* once you live in Wellington.
- **Trips** are runs of nights away. They are named from your own records when you have them (a CSV of documented trips, with purpose, lodging and flight numbers), otherwise from GPS.
- **Flights**: Google's own flights, plus ground segments that are physically impossible on the ground (150 km or more at 200–1,100 km/h), matched to the nearest airport in a small table you keep.
- **Doubtful nights** (no data, or a flight across 03:00) get an inferred answer with a confidence grade, from the GPS before and after and your documented trips.
- **Review.** A Spanish review workbook (and a Review page on the site) lists doubtful nights, unnamed trips and documented trips that GPS contradicts. Your answers are applied on the next run and are never overwritten by a later export.
- **Search**, in Spanish and English, entirely in the browser: "dónde cenamos en Tokio el año pasado", "hotels 2024", "Example Co. meetings last month". The query becomes filters (place, category, dates, meal hours, org) shown as chips.
- **Export.** A full export in Google Timeline's own format, with your corrections applied and marked, plus an archive of nights, trips and saved corrections, so you can leave one day.

## Try the demo

You need Node.js 22 or later and Python 3.10 or later. No `npm install` is needed.

```bash
git clone https://github.com/<you>/timeline.git
cd timeline
npm run demo
```

This writes a synthetic export for Riley, runs the whole pipeline as a first run, builds the site into `out/demo-home/public` and opens a local preview at http://127.0.0.1:8767/. `npm test` builds the demo again and checks the results (nights before and after the move, trips, flights, search, the Access check).

## How it is organised

The repository holds code only. Your exports, work folders, built site and personal settings live in a **data folder** outside the repository (`TRIPS_HOME`), so location data never sits in a git checkout. The `.gitignore` ignores everything except the code folders as a second guard.

```
timeline/                      (this repository)
  pipeline/                    the steps, run in order by refresh.sh
  site/                        build.mjs (static site generator), src/ (browser JS and CSS), vendor/ (Leaflet)
  worker/                      the Cloudflare Worker (Access check + static files), wrangler.example.jsonc
  demo/                        the fictional person: export generator, documented trips, airports, GeoNames subset
  trips.example.json           the config, filled in for the demo person
  test/                        node --test

your data folder/              (TRIPS_HOME, never in git)
  trips.config.json            your config (start from trips.example.json)
  wrangler.jsonc               your Worker settings (start from worker/wrangler.example.jsonc)
  airports.json                airports your flights use
  reference/                   GeoNames files
  sources/                     every Timeline export, as received
  work-YYYY-MM-DD/             one refresh: derived data, corrections, review workbook, export
  public/                      the built site
```

| Step | Script | Output in the work folder |
|---|---|---|
| Read movements | `extract-movements.py` | `movement-analysis.json` (doubtful speeds and distances, flight candidates) |
| Merge with the previous export | `merge-export.py` | `assets-refreshed/` (visits, paths, places, movements); keeps earlier corrections |
| Count nights | `compute-nights.cjs` | `nights.json`, one era per home |
| Name places | `metro-names.py` | `metro-names.json` (nearest city of 250k+ within 40 km) |
| Documented trips | `combine-known-trips.py` | `known-trips-combined.json` |
| Doubtful nights | `night-context.py`, `infer-nights.py` | `night-inferences.json`, `trip-conflicts.json` |
| Days in each country | `count-days.py` | `days.json` |
| Trips (your confirmed and dismissed trips are kept; see `site-answers.json`) | `detect-trips.py` | `trips-detected.json`, `trips-reconcile.json` |
| Export | `export-archive.py` | `export/timeline-<date>.json`, `export/trips-archive-<date>.json` |
| Review workbook | `build-excel.py` (needs `openpyxl`) | `<date>-trips-revision.xlsx`, `review-items.json` |
| Flights from your emails (only with config `flights`) | `import-flights.py` | `flight-register.json` |
| Site | `site/build.mjs` | the data folder's `public/` |

## Your own archive

### 1. The data folder and the config

```bash
mkdir -p ~/trips-data
cp trips.example.json ~/trips-data/trips.config.json
```

Edit `trips.config.json`. Relative paths in it are read from the folder the config is in.

| Key | What |
|---|---|
| `homes` | Your home bases, oldest first: `name`, `country` (ISO code), `lat`, `lon`, `from`, `to` (dates; `null` for "since the data starts" and "still"). The point can be rough: anything within `homeRadiusKm` (default 25) counts as home. |
| `dataGaps` | Periods with no Google records at all, so their nights read "no data" instead of "unknown": `from`, `to`, `reason`, `note`. |
| `orgs` | Who a trip was for (an employer, a client, "Personal"): `name` and the search `words` that mean it. |
| `documentedTrips` | Where your own trip records are: `dir`, `sources` (CSV files in `dir`, or JSON lists in the work folder; lower `tier` wins), `orgRules` (purpose words or file → org), `noteDates`, `toConfirm`. The CSV columns are those of [`demo/documented-trips.csv`](demo/documented-trips.csv). Optional. |
| `site` | `title`, `brand` (the word before "/ trips"), the text about your records, `searchExamples`, `refreshHtml` and `refreshHint`. Optional: `iconDir` (your own `icon.svg` and `icon-180/192/512.png`), `sinceView` (a built-in saved view, `{"name", "from"}`), `homeBasesHtml` and `gapsHtml` (replace the generated About texts), `metroExample`, `searchPlaceholder`, `tripsPlaceholder`, `journalPlaceholder`. |
| `countryNames` | Country names for airport codes whose country has no visit in your data (`{"XX": "Name"}`). |
| `airports` | Path to your airports file (same shape as [`demo/airports.json`](demo/airports.json)). The build prints any flight endpoint with no airport within 60 km. |
| `flights` | Optional flight register from your own records (booking and boarding-pass emails exported to CSV): `register` (CSV files), `aliases` (CSV files used only for codeshare numbers) and `corrections` (a JSON file of your decisions). See [Flight register](#flight-register). Without it, flights come from GPS and documented trips only. |
| `placeAliases`, `metroMerges` | Extra search aliases ("welly" → Wellington), and areas GeoNames splits that should read as one city. |
| `map` | Default map view: `center`, `zoom`. |
| `tripNames` | `auto`: how unconfirmed trips are named. `"off"` (default) keeps the suggested name (the documented trip's name, otherwise the main city and country); `"gps"` uses the automatic name for trips with no documented match; `"unconfirmed"` for every unconfirmed trip. Automatic name: the route of cities where you spent the nights, in arrival order, without your home city ("Tokyo > Singapore"; cards show the three with most nights and "+N"). With no such night: the city with most days in one country, or up to three countries in arrival order; with nothing to name, the suggested name stays. Cities GeoNames names differently from you (a suburb for the city, a town for a beach) can be joined with `metroMerges`. A name you confirmed always wins. |
| `review` | Workbook wording for home (`labels`), Spanish country names (`countryNamesEs`; English names otherwise), possible trips to check against GPS (`possibleTrips`). `reviewFrom` (top level) moves the start of the doubtful-night review; it defaults to the current home's start. |
| `owner`, `formats` | The name written into saved corrections; the export's correction key and file format names. |
| `paths` | `geonames`, `downloads`, `out` and an optional `savedDb`. Defaults: `reference/`, `~/Downloads`, `public/`. |
| `deploy` | `siteUrl`, `accessTeamDomain`, `wranglerConfig` (default `wrangler.jsonc` in the data folder). |
| `keychain` | macOS only, optional: Keychain service names for `cloudflare` (`{service, account}`) and `googlePlaces`, used when the environment variables are not set. |

### 2. GeoNames

Places are named offline from [GeoNames](https://www.geonames.org/) (Creative Commons Attribution 4.0). Download three files into the data folder's `reference/`:

```bash
mkdir -p ~/trips-data/reference && cd ~/trips-data/reference
curl -O https://download.geonames.org/export/dump/cities15000.zip && unzip cities15000.zip
curl -o admin1.txt https://download.geonames.org/export/dump/admin1CodesASCII.txt
curl -o countries.txt https://download.geonames.org/export/dump/countryInfo.txt
```

### 3. First refresh

On the iPhone, export your Timeline from Google Maps (Settings → Apps → Google Maps → Location → Export Timeline data) and copy the file to `~/Downloads`. Then:

```bash
TRIPS_HOME=~/trips-data bash pipeline/refresh.sh
```

The first run starts from an empty archive (`pipeline/init-workdir.py`). Every later run merges the new export into the previous work folder and carries over your saved state and corrections. It refuses an export that is identical to, or not newer than, the last one. It writes the review workbook to Downloads, builds the site, opens a preview, prints a summary and asks **Publish? (y/N)**.

For the review workbook, install `openpyxl` once: `python3 -m venv ~/trips-data/.venv && ~/trips-data/.venv/bin/pip install openpyxl`. Without it the workbook step is skipped.

Your answers go back in with `TRIPS_HOME=~/trips-data bash pipeline/refresh.sh --answers ~/Downloads/<answers file>` (the JSON from the site's Review page, or the filled workbook). Confirmed nights, trips and movement groups are applied; everything answered "no", and every free-text note, is listed in `review-pending.md` for you to apply by hand.

Optional inputs in a work folder, carried to the next one: `calendar-travel-events.json` (calendar flights and hotels, used for doubtful nights and calendar stops), `visit-name-overrides.json` (your own names for a visit or a Google place), `places-resolved.json` (named places; see `pipeline/places-*.py`, which can ask Google Places for names by place ID with `GOOGLE_PLACES_API_KEY`; it is a paid API with a free tier).

### Flight register

GPS knows when a flight segment starts and ends, not which flight it was, and its segment often includes taxiing, waits on the ground or a connection. If you have your flights in a CSV (for example extracted from booking and boarding-pass emails), the config's `flights` key adds them. Columns, with a header row: `date_local, flight_no, marketing_airline, operating_airline, from_iata, to_iata, sched_dep_local, sched_arr_local, aircraft, status` (other columns are ignored and never copied); `status` is `flown`, `unknown`, `changed` or `cancelled`. The demo has an example: [`demo/flights-from-email.csv`](demo/flights-from-email.csv).

- Every airport code must be in your airports file; time zones come from the GeoNames city nearest each airport.
- Each GPS flight is matched to one row: departure date within a day, both GPS ends within 75 km of the row's airports, closest scheduled departure first. The row's flight number and airports win; a different number already on the flight is kept as an alias.
- The scheduled gate-to-gate time becomes the flight's time on the site, with the GPS time beside it, marked when GPS ran over an hour longer. A GPS start an hour or more after the schedule shows as "scheduled 08:30, departed 10:30".
- A GPS segment from one leg's origin to a connecting leg's destination is split into the two legs.
- `flown` rows with no GPS flight become documented flights in their trip (counts, distance, routes; nights do not change). A round trip from home with no trip around it becomes a documented trip, its nights counted from the flight dates. A `flown` row on a route that already has a flight within a day is taken as a duplicate or rebooking and only listed in the build log.
- `unknown` rows count only when a GPS flight confirms them; `changed` and `cancelled` rows are never loaded.
- `aliases` files add another airline's number to a row with the same date, route and scheduled departure (a codeshare).
- `corrections` ([example](demo/flight-corrections.json)): `set` changes fields of the one row a `match` finds, `add` adds rows, `dropGps` takes GPS flights off the site by start time (`"YYYY-MM-DDTHH:MM"`, the raw data keeps them), `nightNames` names the stay of a night by its morning date. A `note` field is shown next to the flight.

### 4. Deploy behind Cloudflare Access

1. In Cloudflare Zero Trust, create an Access application for your hostname (for example `trips.example.com`) with a policy that allows only your email, and note its audience (AUD) tag and your team domain.
2. Copy `worker/wrangler.example.jsonc` to the data folder as `wrangler.jsonc` and fill in the placeholders: Worker name, account id, route, the absolute path to this repository's `worker/src/index.js`, the AUD tag, the team domain and your email. `assets.directory` stays `./public`.
3. Put `siteUrl` and `accessTeamDomain` in the config's `deploy` block.
4. Provide a Cloudflare API token with Workers edit rights: `CLOUDFLARE_API_TOKEN=... TRIPS_HOME=~/trips-data bash pipeline/refresh.sh`, or name a Keychain item in the config.

After publishing, the script checks that the home page, a trip page, two data files and the export page all answer with a redirect to your Access sign-in, with and without a forged `Cf-Access-Jwt-Assertion` header. The Worker checks the Access token itself too, so a mistake in the Access policy alone does not open the site.

## Limits

- Only the iPhone export format is read (one JSON array of segments with `geo:` points). Android's export (`semanticSegments`, different coordinate strings) is on the [roadmap](ROADMAP.md).
- Homes are edited in the config file; there is no settings page yet.
- Trip names and country lists leave out the country of your current home, also for trips from an earlier home.
- The doubtful-night review covers the current home's years only.
- Static asset files must stay under 25 MiB (a Workers limit); a very long history's export file may need splitting by year.

## Licence

MIT, see [LICENSE](LICENSE). Leaflet ships with its own licence in `site/vendor/`. The GeoNames subset in `demo/geonames/` is CC BY 4.0. Map tiles are © OpenStreetMap contributors.
