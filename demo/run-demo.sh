#!/bin/bash
# Build the demo site from scratch: a synthetic Timeline export for a fictional person, run through the
# same refresh as a real archive (first run), with no publishing. Output: out/demo-home/public.
# Usage: bash demo/run-demo.sh [--no-preview]
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
HOME_DIR="$REPO/out/demo-home"
rm -rf "$HOME_DIR"
mkdir -p "$HOME_DIR/downloads"
python3 -I "$REPO/demo/make-demo-export.py" "$HOME_DIR/downloads/Timeline.json"
python3 -I "$REPO/pipeline/init-workdir.py" "$HOME_DIR" >/dev/null
cp "$REPO/demo/places-resolved.json" "$HOME_DIR/work-2000-01-01/"
TRIPS_HOME="$HOME_DIR" TRIPS_CONFIG="$REPO/trips.example.json" bash "$REPO/pipeline/refresh.sh" --no-publish "$@"
