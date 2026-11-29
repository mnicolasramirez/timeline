# Changelog

## Unreleased

- **Re-runs respect your answers.** A confirmed trip keeps its dates and its ID on every later refresh, a trip answered "not a trip" becomes a dismissed period, and a newly detected run of nights that overlaps either one is dropped (listed in `trips-reconcile.json` and the refresh summary). Answers now store the trip's dates; older answers get them from the next run's detection.
- **Days in each country** (`pipeline/count-days.py`, `data/days.json`): a day counts for every country with presence that day, from visits, path points and nights; points faster than 500 km/h or inside a flight do not count, a city needs 60 minutes, silences of up to 7 days with the same country on both sides are filled in. Statistics shows it per calendar year with a line at 183 days, and the country table gains a Days column.
- **Automatic trip names** (`autoName` in `trips-detected.json`, config `tripNames.auto`): one country → the city with most days there; several → up to three countries in arrival order. Off by default; names you confirmed always win.
- Thresholds for the three come from the descriptions of Dawarich's trip reconciler, residency counter and trip namer, reimplemented here.

## 0.1.0 (2026-11-28)

First public release.

- Pipeline from a Google Timeline export (iPhone format) to nights, trips, flights, a review workbook and a Google-compatible export, with corrections that survive later exports.
- Static site: map, trips, statistics, journal, search (Spanish and English), year in review, review page, export.
- Cloudflare Worker that serves the site only behind Cloudflare Access.
- Everything personal in one config file; a fictional demo person and a synthetic export so it runs out of the box.
