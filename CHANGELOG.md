# Changelog

## Unreleased

- **Flight register from your own records** (config `flights`, `pipeline/import-flights.py`, `flight-register.json`): a CSV of your flights (booking and boarding-pass emails) matched to GPS flights by date and airports. It fills flight numbers and corrects airport codes; the airline's scheduled gate-to-gate time becomes the flight time, with GPS beside it and marked when it runs longer; late departures read "scheduled X, departed Y"; GPS segments merged at a connection are split into their legs; flown legs GPS missed are added as documented flights, and round trips from before the GPS data as documented trips; codeshare numbers are kept as aliases and are searchable. A corrections file records your decisions (fields to change, rows to add, GPS flights to drop, a name for a night). Trip pages list each flight's time, delay and note; the flights CSV export gains the schedule columns.
- **Re-runs respect your answers.** A confirmed trip keeps its dates and its ID on every later refresh, a trip answered "not a trip" becomes a dismissed period, and a newly detected run of nights that overlaps either one is dropped (listed in `trips-reconcile.json` and the refresh summary). Answers now store the trip's dates; older answers get them from the next run's detection.
- **Days in each country** (`pipeline/count-days.py`, `data/days.json`): a day counts for every country with presence that day, from visits, path points and nights; points faster than 500 km/h or inside a flight do not count, a city needs 60 minutes, silences of up to 7 days with the same country on both sides are filled in. On Statistics, the Countries and territories card switches between days and flights for the selected period, with a line at 183 days when the period is a year or less, and the country table gains a Days column.
- **Automatic trip names** (`autoName` in `trips-detected.json`, config `tripNames.auto`): the route of cities where you spent the nights, in arrival order, without your home city ("Tokyo > Singapore"); for trips with no such night, the city with most days or up to three countries in arrival order. Off by default; names you confirmed always win.
- **Flight dashboard (Statistics).** Tooltips on every chart, the airport map and the country bars, by hover, tap or keyboard (period, flights, share, hours, distance, most flown route). Total flights fills its card, shows each value on its bar and leaves empty periods empty; "Day" is now "Weekday". Flight types: domestic and international add up to all flights, with long haul (6 hours or more) counted within them, and the bars share one label column. Flight times are labelled gate to gate (GPS, taxi included) with a typical scheduled time for the distance beside them.
- The re-run rules, the day-counting thresholds and the naming fallback come from the descriptions of Dawarich's trip reconciler, residency counter and trip namer, reimplemented here.

## 0.1.0 (2026-11-28)

First public release.

- Pipeline from a Google Timeline export (iPhone format) to nights, trips, flights, a review workbook and a Google-compatible export, with corrections that survive later exports.
- Static site: map, trips, statistics, journal, search (Spanish and English), year in review, review page, export.
- Cloudflare Worker that serves the site only behind Cloudflare Access.
- Everything personal in one config file; a fictional demo person and a synthetic export so it runs out of the box.
