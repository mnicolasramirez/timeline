# Roadmap

Ideas, roughly in order. Nothing here is promised.

## Settings without editing a file

- **A settings page for home bases.** Home bases (and orgs, aliases and the site title) live in `trips.config.json` today, which works for one person who is comfortable with JSON. A small admin page behind the same Access check would let you add a move ("from this date I live here"), pick the point on a map, and rebuild. The site is read-only today, so this needs a place to store settings (a KV namespace or an R2 object) and a rebuild trigger.

## Correctness

- **Home country per era.** Trip names and country lists leave out the country of the current home, also for trips taken while living elsewhere. They should use the home of the trip's own dates.
- **Doubtful-night review for every era**, not only the current home's years.
- **Several data gaps in Statistics.** All gaps are applied to the nights; only the first is described on the Statistics page.
- **Re-runs that respect corrections everywhere**: a `touched` flag on trips and dismissed periods in the review answers, so a new export can never replace a trip you confirmed or renamed.

## More data in

- **Android exports** (`semanticSegments`, `latLng` strings).
- **Phone logging without Google**: an OwnTracks-compatible endpoint on the Worker, merged by the pipeline.

## More to see

- **Days in each country** beside nights, for residency questions.
- **Better trip names**: one country → the city with most days; several → up to three countries in arrival order.
- **Questions in plain language** answered by a language model that may only call the existing search as read-only tools (stops, nights, trips, flights), behind the same Access check.
- **Offline maps** (vector tiles from R2) and an English review workbook.
