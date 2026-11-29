#!/bin/bash
# refresh.sh — one command to refresh the site from a new Google Timeline export.
# 1. Export Timeline from Google Maps on the iPhone and copy the file to the computer's Downloads folder
#    (it arrives as "Timeline.json" or "Timeline N.json").
# 2. Run: TRIPS_HOME=<your data folder> bash <repo>/pipeline/refresh.sh
# It copies the export to sources/, makes a new work-YYYY-MM-DD/ folder, runs every pipeline step,
# writes the review workbook to Downloads, builds the site into <data folder>/public, opens a local preview,
# prints a summary and asks "Publish? (y/N)". Nothing goes online without that yes.
# Options: --no-preview (skip opening the browser), --no-publish (stop after the summary).
# Review answers: refresh.sh --answers ~/Downloads/trips-review-answers-YYYY-MM-DD.json
#   (or the filled .xlsx workbook) applies them to the latest work folder, rebuilds, previews and asks to publish.
# Settings come from $TRIPS_HOME/trips.config.json (or $TRIPS_CONFIG). See the README.

set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
TRIPS_HOME="${TRIPS_HOME:-$PWD}"
export TRIPS_CONFIG="${TRIPS_CONFIG:-$TRIPS_HOME/trips.config.json}"
PREVIEW=1; PUBLISH=1; ANSWERS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --no-preview) PREVIEW=0 ;;
    --no-publish) PUBLISH=0 ;;
    --answers) shift; ANSWERS="${1:-}" ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
  esac
  shift
done

cd "$TRIPS_HOME" || { echo "Could not find the data folder $TRIPS_HOME."; exit 1; }
[ -f "$TRIPS_CONFIG" ] || { echo "No config file at $TRIPS_CONFIG. Copy trips.example.json from the repository there and edit it."; exit 1; }
PY="python3 -I"
P="$REPO/pipeline"
H="$PY $P/refresh-helper.py"
VPY="python3 -I"
for v in "$TRIPS_HOME/.venv/bin/python" "$REPO/.venv/bin/python"; do [ -x "$v" ] && { VPY="$v -I"; break; }; done
REF=$($H path paths.geonames "$TRIPS_HOME/reference")
SQLITE=$($H path paths.savedDb -)
DOWNLOADS=$($H path paths.downloads "$HOME/Downloads")
export TRIPS_OUT=$($H path paths.out "$TRIPS_HOME/public")
SITE_URL=$($H config deploy.siteUrl)
ACCESS_HOST=$($H config deploy.accessTeamDomain); ACCESS_HOST="${ACCESS_HOST#https://}"; ACCESS_HOST="${ACCESS_HOST%/}"
WRANGLER=$($H path deploy.wranglerConfig "$TRIPS_HOME/wrangler.jsonc")
PREVIEW_PORT=$($H config preview.port 8080)
TODAY=$(date +%Y-%m-%d)
LOG=""

say()  { printf '%s\n' "$*"; }
step() { printf '  %-44s' "$1"; }
stop() {
  printf '\n\n'
  say "Stopped: $1"
  [ -n "${2:-}" ] && say "$2"
  [ -n "$LOG" ] && say "The details are in: $LOG"
  say "Nothing was published. The live site is unchanged."
  exit 1
}
# run "label" command... : runs quietly, logs everything, stops with a plain message on failure.
run() {
  local label="$1"; shift
  step "$label"
  if "$@" >>"$LOG" 2>&1; then say "done"; else
    say "FAILED"
    stop "the step \"$label\" did not finish." "The last lines of the log usually say why."
  fi
}

say ""
say "Trips refresh · $TODAY"
say "────────────────────────────────────────────────────────"

# Test mode: TRIPS_REFRESH_TEST=<scratch dir> reruns the last export into that folder end to end,
# with no copy to sources/, no preview and no publish (the site is built into <scratch dir>/public).
TEST="${TRIPS_REFRESH_TEST:-}"
if [ -n "$TEST" ]; then PREVIEW=0; PUBLISH=0; DOWNLOADS="$TEST"; mkdir -p "$TEST"; export TRIPS_OUT="$TEST/public"; fi

if [ -n "$ANSWERS" ]; then
# --- Answers mode: apply review answers to the latest work folder, then rebuild ---------------------
  [ -f "$ANSWERS" ] || stop "could not find the answers file: $ANSWERS" "Drag the file from Finder into Terminal after typing --answers and a space."
  W=$(ls -d work-20??-??-?? work-20??-??-??-* 2>/dev/null | sort | tail -1)
  if [ -n "$TEST" ]; then cp -R "$W" "$TEST/work-answers-$$"; W="$TEST/work-answers-$$"; fi
  [ -n "$W" ] && [ -e "$W/review-items.json" ] || stop "the latest work folder has no review list (review-items.json)." "Run a refresh with a new Timeline export first."
  case "$W" in /*) LOG="$W/refresh.log" ;; *) LOG="$TRIPS_HOME/$W/refresh.log" ;; esac; printf '\n--- answers %s %s\n' "$(date)" "$ANSWERS" >>"$LOG"
  SNAP=$(mktemp -d); cp "$W/trips-detected.json" "$W/night-inferences.json" "$SNAP/" 2>/dev/null; cp -R "$W/assets-refreshed" "$SNAP/" 2>/dev/null
  PREV="$SNAP"; SRC=$(ls sources/*.json | sort | tail -1); NEW_END=""
  say "  Answers: $(basename "$ANSWERS") · applying to $W"
  say ""
  run "Applying your answers"        $VPY "$P/import-answers.py" "$W" "$ANSWERS"
  grep -E '^[0-9]+ (answers read|applied)|^Needs a decision' "$LOG" | tail -3 | sed 's/^/    /'
else
# --- 1. Find the export -------------------------------------------------------
mkdir -p sources
if [ -n "$TEST" ]; then NEW=$(ls sources/*.json | sort | tail -1); else
NEW=$($H newest "$DOWNLOADS") || stop "there is no Timeline file in $DOWNLOADS." \
  "On the iPhone: Settings → Apps → Google Maps → Location → Export Timeline data, then copy the file to this computer and run the refresh again."
fi
say "  Export found: $(basename "$NEW") ($(du -h "$NEW" | cut -f1 | tr -d ' '))"
LAST_SRC=$(ls sources/*.json 2>/dev/null | sort | tail -1)
if [ -n "$TEST" ]; then CHECK=test; RC=0; else CHECK=$($H check "$NEW" sources); RC=$?; fi
case $RC in
  0) NEW_END="$CHECK" ;;
  3) stop "this export was already imported (it is identical to sources/$CHECK)." "Export a fresh copy from the phone and try again." ;;
  4) stop "this export is not newer than the last one (its data ends ${CHECK%%|*}, the last import ends ${CHECK##*|})." "Export a fresh copy from the phone, or delete the old Timeline files from Downloads." ;;
  5) stop "$(basename "$NEW") does not look like a Google Timeline export." "It should be the file Google Maps exports from the iPhone." ;;
  *) stop "could not read $(basename "$NEW")." ;;
esac
say "  New data through $NEW_END${LAST_SRC:+ (the last import is $(basename "$LAST_SRC"))}"

# --- 2. New work folder -------------------------------------------------------
PREV=$(ls -d work-20??-??-?? work-20??-??-??-* 2>/dev/null | sort | tail -1)
if [ -z "$PREV" ]; then
  say "  First run: starting from an empty archive."
  $PY "$P/init-workdir.py" "$TRIPS_HOME" >/dev/null || stop "could not create the first work folder."
  PREV=work-2000-01-01
fi
W="work-$TODAY"; i=2; [ -n "$TEST" ] && W="$TEST/work-test-$$"
while [ -e "$W" ]; do W="work-$TODAY-$i"; i=$((i+1)); done
mkdir "$W" || stop "could not create the folder $W."
case "$W" in /*) LOG="$W/refresh.log" ;; *) LOG="$TRIPS_HOME/$W/refresh.log" ;; esac
: >"$LOG"
N=$(ls sources/*-timeline-*.json 2>/dev/null | sed -E 's/.*-timeline-([0-9]+)\.json/\1/' | sort -n | tail -1)
N=$(( ${N:-0} + 1 ))
SRC="sources/$TODAY-timeline-$N.json"
if [ -n "$TEST" ]; then SRC="$NEW"; else cp "$NEW" "$SRC" || stop "could not copy the export into sources/."; fi
[ -n "$LAST_SRC" ] || LAST_SRC="$PREV/empty-export.json"
say "  Copied to $SRC · working in $W (carrying over from $PREV)"
say ""

# Saved state and corrections carried from the previous refresh, plus named places and saved answers.
for f in state-rev6.json night-overrides.json known-trip-corrections.json calendar-travel-events.json places-resolved.json visit-name-overrides.json site-answers.json review-answers.json; do
  [ -e "$PREV/$f" ] && cp "$PREV/$f" "$W/"
done
for f in "$PREV"/answers-*.json; do [ -e "$f" ] && cp "$f" "$W/"; done
[ -d "$PREV/known-trips-raw" ] && cp -R "$PREV/known-trips-raw" "$W/"
[ -e "$W/state-rev6.json" ] || stop "the saved state (state-rev6.json) is missing in $PREV."
[ -e "$REF/cities15000.txt" ] || stop "the GeoNames files are missing in $REF." "See the README, section GeoNames."

# --- 3. Pipeline --------------------------------------------------------------
run "Reading movements"            $PY "$P/extract-movements.py" --source "$SRC" --output "$W/movement-analysis.json" --geonames "$REF/cities15000.txt"
run "Merging with the last export" $PY "$P/merge-export.py" --previous "$LAST_SRC" --source "$SRC" --assets "$PREV/assets-refreshed" --analysis "$W/movement-analysis.json" --state "$PREV/state-rev6.json" --reference "$REF" --output "$W/assets-refreshed"
fi
[ -e "$W/night-overrides.json" ] || echo '{}' >"$W/night-overrides.json"
run "Counting nights"              node "$P/compute-nights.cjs" "$W/assets-refreshed" "$W/state-rev6.json" "$W/night-overrides.json" "$W/nights.json"
run "Naming places"                $PY "$P/metro-names.py" "$W/assets-refreshed" "$REF" "$W/metro-names.json"
run "Documented trips"             $PY "$P/combine-known-trips.py" "$W"
run "Doubtful nights"              $PY "$P/night-context.py" "$W/assets-refreshed" "$W/nights.json" "$W/night-context.json"
run "Inferring doubtful nights"    $PY "$P/infer-nights.py" "$W"
run "Days in each country"         $PY "$P/count-days.py" "$W" "$W/assets-refreshed" "$REF"
run "Finding trips"                $PY "$P/detect-trips.py" "$W" "$W/assets-refreshed"
run "Export files"                 $PY "$P/export-archive.py" "$W" "$W/assets-refreshed" "$SRC" "$SQLITE" "$W/export"

XLSX="$TODAY-trips-revision.xlsx"; i=2
while [ -e "$DOWNLOADS/$XLSX" ]; do XLSX="$TODAY-trips-revision-$i.xlsx"; i=$((i+1)); done
if $VPY -c 'import openpyxl' 2>/dev/null; then
  run "Review workbook"            $VPY "$P/build-excel.py" "$W" "$W/assets-refreshed" "$W/$XLSX"
  cp "$W/$XLSX" "$DOWNLOADS/$XLSX" >>"$LOG" 2>&1
else
  say "  Review workbook                             skipped (openpyxl is not installed; see the README)"; XLSX=""
fi

if [ -n "$($H config flights.register)" ]; then
  run "Flights from your emails"   $PY "$P/import-flights.py" "$W" "$REF"
  grep -E '^[0-9]+ register rows usable|^Flown row with an airport missing|^Correction matches' "$LOG" | tail -3 | sed 's/^/    /'
else rm -f "$W/flight-register.json"
fi
ANS="$W/site-answers.json"
[ -e "$ANS" ] || ANS=$(ls "$W"/answers-*.json 2>/dev/null | sort | tail -1)
run "Building the site"            node "$REPO/site/build.mjs" "$W" "$W/assets-refreshed" ${ANS:+"$ANS"}
grep -E '^Flight register:|^Flown rows not added|^Documented flights with no trip' "$LOG" | tail -3 | sed 's/^/    /'

# --- 4. Preview ---------------------------------------------------------------
if [ "$PREVIEW" = 1 ]; then
  if ! lsof -nP -iTCP:$PREVIEW_PORT -sTCP:LISTEN >/dev/null 2>&1; then
    nohup python3 -m http.server $PREVIEW_PORT --bind 127.0.0.1 --directory "$TRIPS_OUT" >/dev/null 2>&1 &
    sleep 1
  fi
  open "http://127.0.0.1:$PREVIEW_PORT/" 2>/dev/null || xdg-open "http://127.0.0.1:$PREVIEW_PORT/" 2>/dev/null
fi

# --- 5. Summary ---------------------------------------------------------------
say ""
say "Summary"
say "────────────────────────────────────────────────────────"
$H summary "$W" "$PREV" ${ANSWERS:+--answers} 2>>"$LOG" || say "  (summary unavailable; the site was built)"
[ -n "$XLSX" ] && say "  Review workbook: ${DOWNLOADS/#$HOME/~}/$XLSX"
[ "$PREVIEW" = 1 ] && say "  Local preview:   http://127.0.0.1:$PREVIEW_PORT/ (opened in the browser)"
say ""

if [ "$PUBLISH" = 0 ]; then say "Not published (--no-publish). Run the refresh again to publish."; exit 0; fi
if [ -z "$SITE_URL" ] || [ ! -f "$WRANGLER" ]; then say "Not published: no deploy settings (deploy.siteUrl in the config and $WRANGLER)."; exit 0; fi
printf 'Publish? (y/N) '
read -r ANSWER
case "$ANSWER" in
  y|Y|yes|YES|s|S|si|sí) ;;
  *) say "Not published. The live site is unchanged; the new data stays in $W."; exit 0 ;;
esac

# --- 6. Publish and check -----------------------------------------------------
say ""
step "Publishing to Cloudflare"
TOKEN="${CLOUDFLARE_API_TOKEN:-}"
KC_SERVICE=$($H config keychain.cloudflare.service); KC_ACCOUNT=$($H config keychain.cloudflare.account)
if [ -z "$TOKEN" ] && [ -n "$KC_SERVICE" ]; then
  TOKEN=$(security find-generic-password -s "$KC_SERVICE" ${KC_ACCOUNT:+-a "$KC_ACCOUNT"} -w 2>/dev/null) || stop "the Cloudflare key is not in the Keychain (service \"$KC_SERVICE\")." "If macOS asked for permission and you said no, run the refresh again and click Allow."
fi
[ -n "$TOKEN" ] || stop "no Cloudflare token." "Set CLOUDFLARE_API_TOKEN, or name a Keychain item under \"keychain.cloudflare\" in the config."
if (cd "$REPO" && CLOUDFLARE_API_TOKEN="$TOKEN" npx --yes wrangler deploy --config "$WRANGLER") >>"$LOG" 2>&1; then say "done"; else
  unset TOKEN; say "FAILED"; stop "Cloudflare did not accept the upload." "The live site keeps the previous version."
fi
unset TOKEN
VERSION=$(grep -Eo 'Current Version ID: [0-9a-f-]+' "$LOG" | tail -1 | awk '{print $4}')

if [ -z "$ACCESS_HOST" ]; then say ""; say "Published${VERSION:+ (version $VERSION)}. No Access team domain in the config, so the sign-in check was skipped."; exit 0; fi
step "Checking that the site is still private"
TRIP=$(ls -d "$TRIPS_OUT"/trips/*/ 2>/dev/null | head -1 | sed "s#^$TRIPS_OUT##")
BAD=""
for p in / "$TRIP" /data/meta.json /data/visits.json /export/; do
  for forged in "" "Cf-Access-Jwt-Assertion: forged.token.value"; do
    if [ -n "$forged" ]; then R=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "$forged" "$SITE_URL$p")
    else R=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$SITE_URL$p"); fi
    echo "check $p ${forged:+(forged token)}: $R" >>"$LOG"
    case "$R" in 302\ https://$ACCESS_HOST/*) ;; *) BAD="$BAD $p" ;; esac
  done
done
if [ -n "$BAD" ]; then
  say "PROBLEM"
  say ""
  say "WARNING: these addresses did not ask for a sign-in:$BAD"
  say "Roll back now: npx wrangler rollback --config \"$WRANGLER\". Log: $LOG"
  exit 2
fi
say "done"
say ""
say "Published${VERSION:+ (version $VERSION)}. $SITE_URL${NEW_END:+ now shows data through $NEW_END}${ANSWERS:+ now includes your answers}."
say "Every address checked asks for a sign-in, including with a forged token."
