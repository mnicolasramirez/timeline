#!/usr/bin/env python3
"""Read every movement (activity segment) of a Google Timeline export and flag the doubtful ones
(impossible speeds, absurd distances, flight fragments) into an advisory review dataset. Changes nothing.
Usage: python3 -I extract-movements.py --source <export.json> --output <movement-analysis.json> --geonames <cities15000.txt>"""
import argparse
import bisect
import collections
import datetime as dt
import decimal
import hashlib
import json
import math
from pathlib import Path


MODE_SPEED_KMH = {
    "walking": 20, "running": 35, "cycling": 70,
    "in passenger vehicle": 200, "in bus": 160, "in train": 350,
    "in subway": 130, "in tram": 110, "motorcycling": 220,
    "in ferry": 120, "flying": 1200,
}


def instant_ms(value):
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Source timestamp lacks an explicit timezone")
    return int(round(parsed.timestamp() * 1000))


def coordinate(value):
    try:
        if not isinstance(value, str) or not value.startswith("geo:"):
            return None
        lat, lon = map(float, value[4:].split(","))
        if not math.isfinite(lat) or not math.isfinite(lon):
            return None
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            return None
        return [lat, lon]
    except (ValueError, TypeError):
        return None


def usable(point):
    return point is not None and point != [0.0, 0.0]


def haversine(a, b):
    if not usable(a) or not usable(b):
        return None
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    x = math.sin((p2 - p1) / 2) ** 2
    x += math.cos(p1) * math.cos(p2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 6371008.8 * 2 * math.asin(min(1.0, math.sqrt(max(0.0, x))))


def number(value):
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (ValueError, TypeError):
        return None


def rounded(value, digits=6):
    return round(value, digits) if value is not None else None


def read_cities(path):
    if not path.exists():
        return [], None
    raw = path.read_bytes()
    cities = []
    for line in raw.decode("utf-8").splitlines():
        fields = line.split("\t")
        if len(fields) == 19:
            cities.append({"name": fields[1], "countryCode": fields[8],
                           "point": [float(fields[4]), float(fields[5])]})
    return cities, hashlib.sha256(raw).hexdigest()


def nearest_city(point, cities):
    if not usable(point) or not cities:
        return None
    city = min(cities, key=lambda item: haversine(point, item["point"]))
    return {"name": city["name"], "countryCode": city["countryCode"],
            "distanceMeters": rounded(haversine(point, city["point"]), 1),
            "status": "nearest offline gazetteer city; not a verified visit or airport"}


def extract(args):
    source = Path(args.source)
    output = Path(args.output)
    if output.exists():
        raise FileExistsError("Output already exists; choose a new --output path")
    raw = source.read_bytes()
    source_hash = hashlib.sha256(raw).hexdigest()
    records = json.loads(raw)
    path_points = []
    for record in records:
        if "timelinePath" in record:
            start_ms = instant_ms(record["startTime"])
            for item in record["timelinePath"]:
                point = coordinate(item["point"])
                if usable(point):
                    offset = decimal.Decimal(item["durationMinutesOffsetFromStartTime"]) * 60000
                    offset_ms = int(offset.to_integral_value(rounding=decimal.ROUND_HALF_UP))
                    path_points.append((start_ms + offset_ms, point))
    path_points.sort(key=lambda item: item[0])
    point_times = [item[0] for item in path_points]
    cities, cities_hash = read_cities(Path(args.geonames))
    movements = []
    candidates = []
    for source_index, record in enumerate(records):
        if "activity" not in record:
            continue
        activity = record["activity"]
        candidate = activity.get("topCandidate", {})
        canonical = json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        content_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        start_ms, end_ms = instant_ms(record["startTime"]), instant_ms(record["endTime"])
        minutes = (end_ms - start_ms) / 60000
        hours = minutes / 60
        start_point, end_point = coordinate(activity.get("start")), coordinate(activity.get("end"))
        endpoint_meters = haversine(start_point, end_point)
        distance = number(activity.get("distanceMeters"))
        mode = candidate.get("type")
        probability = number(candidate.get("probability"))
        source_speed = distance / 1000 / hours if distance is not None and distance >= 0 and hours > 0 else None
        endpoint_speed = endpoint_meters / 1000 / hours if endpoint_meters is not None and hours > 0 else None
        movement = {
            "id": "google-activity-" + content_hash[:20],
            "stableId": "sha256:" + content_hash,
            "sourceIndex": source_index,
            "start": record["startTime"], "end": record["endTime"],
            "startMs": start_ms, "endMs": end_ms, "durationMinutes": minutes,
            "mode": mode, "sourceDistanceMeters": distance,
            "candidateProbability": probability,
            "activityProbability": number(activity.get("probability")),
            "activityProbabilityPresent": "probability" in activity,
            "startPoint": [round(x, 6) for x in start_point] if start_point else None,
            "endPoint": [round(x, 6) for x in end_point] if end_point else None,
            "endpointGreatCircleMeters": rounded(endpoint_meters, 3),
            "sourceImpliedSpeedKmh": rounded(source_speed),
            "endpointImpliedSpeedKmh": rounded(endpoint_speed),
            "candidateConfidenceStatus": ("missing" if probability is None else
                "zero-recorded" if probability == 0 else "below-0.5" if probability < .5 else
                "0.5-to-below-0.8" if probability < .8 else "at-least-0.8"),
            "flags": [], "suggestedMode": None, "suggestedModeRationale": None,
            "suggestionConfirmed": False, "reviewDisposition": "unreviewed", "excluded": False,
            "rawSource": record,
        }

        def flag(code, severity, reason):
            movement["flags"].append({"code": code, "severity": severity, "reason": reason})

        if minutes <= 0:
            flag("non_positive_duration", "error", "End time is not later than start time; speeds cannot be interpreted.")
        if start_point is None or end_point is None:
            flag("invalid_endpoint_coordinate", "error", "An endpoint is missing or outside latitude/longitude bounds; displacement is null.")
        elif not usable(start_point) or not usable(end_point):
            flag("zero_zero_endpoint_sentinel", "error", "An endpoint is exactly 0,0 and is treated as a potential missing-coordinate sentinel; displacement is null.")
        if distance is None or distance < 0:
            flag("invalid_source_distance", "error", "Source distance is missing, non-finite or negative.")
        elif distance == 0:
            if endpoint_meters is not None and endpoint_meters > 100:
                flag("zero_distance_with_displacement", "warning", f"Recorded distance is zero but endpoints are {endpoint_meters / 1000:.2f} km apart.")
            else:
                flag("zero_source_distance", "info", "Recorded distance is zero; this does not establish that no movement occurred.")
        if endpoint_meters is not None and endpoint_meters > 1000 and distance is not None and 0 <= distance < .8 * endpoint_meters:
            flag("distance_below_endpoint_displacement", "warning", f"Source distance {distance / 1000:.2f} km is below 80% of the {endpoint_meters / 1000:.2f} km endpoint separation; at least one field is incomplete or inconsistent.")
        if source_speed is not None and source_speed > 1500:
            flag("impossible_source_speed", "error", f"Source distance and duration imply {source_speed:.0f} km/h, beyond the broad 1,500 km/h personal-travel screen; review distance or timing, not just mode.")
        if endpoint_speed is not None and endpoint_speed > 1500:
            flag("impossible_endpoint_speed", "error", f"Endpoints and duration imply {endpoint_speed:.0f} km/h; a coordinate or timestamp may be wrong, so no flight correction is suggested.")
        if mode in MODE_SPEED_KMH:
            threshold = MODE_SPEED_KMH[mode]
            if source_speed is not None and source_speed > threshold:
                flag("source_speed_above_mode_screen", "warning", f"Source distance implies {source_speed:.1f} km/h for '{mode}', above the {threshold} km/h screening threshold.")
            if endpoint_speed is not None and endpoint_speed > threshold:
                flag("endpoint_speed_above_mode_screen", "warning", f"Endpoint displacement implies {endpoint_speed:.1f} km/h for '{mode}', above the {threshold} km/h screening threshold.")
        if distance is not None and endpoint_meters is not None and distance > 100000 and distance > 10 * max(endpoint_meters, 1) and source_speed is not None and source_speed > 200:
            flag("source_distance_exceeds_endpoint_scale", "warning", f"Recorded {distance / 1000:.1f} km exceeds 10 times the {endpoint_meters / 1000:.2f} km endpoint separation while implying over 200 km/h; investigate distance or time corruption before suggesting a flight.")
        if minutes > 1440:
            flag("duration_over_24_hours", "warning", f"One inferred movement spans {minutes / 60:.1f} hours; it may aggregate gaps or multiple journeys.")
        if mode == "flying":
            if distance is not None and distance < 50000:
                flag("flying_source_distance_below_50km", "warning", "A flying-labelled segment records under 50 km; it may be a fragment, incomplete distance or wrong mode.")
            if source_speed is not None and source_speed < 100:
                flag("flying_source_speed_below_100kmh", "warning", "Source distance averages under 100 km/h for a flying-labelled segment; inspect endpoints and context.")

        plausible_air = (mode == "in passenger vehicle" and 20 <= minutes <= 1080 and
                         endpoint_meters is not None and endpoint_meters >= 150000 and
                         endpoint_speed is not None and 250 <= endpoint_speed <= 1100 and
                         not any(f["severity"] == "error" for f in movement["flags"]))
        if plausible_air:
            lo, hi = bisect.bisect_left(point_times, start_ms), bisect.bisect_right(point_times, end_ms)
            matching = path_points[lo:hi]
            near_start = sum(haversine(p, start_point) <= 25000 for _, p in matching)
            near_end = sum(haversine(p, end_point) <= 25000 for _, p in matching)
            both_ends = near_start > 0 and near_end > 0
            movement["possibleAirTravelEvidence"] = {
                "candidateMode": "flying", "confirmed": False,
                "pathPointCount": len(matching), "pathPointsWithin25kmOfStart": near_start,
                "pathPointsWithin25kmOfEnd": near_end, "bothEndsHavePathSupport": both_ends,
                "startNearestCity": nearest_city(start_point, cities),
                "endNearestCity": nearest_city(end_point, cities),
                "limitation": "Could contain ground and air movement; endpoint distance is not measured flown mileage.",
            }
            explanation = (f"Car-labelled endpoints are {endpoint_meters / 1000:.1f} km apart over {minutes / 60:.2f} hours "
                           f"({endpoint_speed:.1f} km/h). Source distance is only {distance / 1000:.2f} km. ")
            if both_ends:
                movement["suggestedMode"] = "flying"
                movement["suggestedModeRationale"] = explanation + "Timestamp-matched path samples occur within 25 km of both endpoints. Possible flight or mixed ground/air segment; user confirmation and distance review are still required."
                flag("possible_air_travel_with_path_support", "warning", movement["suggestedModeRationale"])
            else:
                flag("possible_air_travel_insufficient_path_support", "info", explanation + "Path samples do not corroborate both endpoints, so no replacement mode is suggested.")
            candidates.append(movement)
        movements.append(movement)

    movements.sort(key=lambda item: (item["startMs"], item["sourceIndex"]))
    assert len(movements) == sum("activity" in r for r in records)
    assert len({m["stableId"] for m in movements}) == len(movements)
    reference = Path(args.detail_reference) if args.detail_reference else None
    identity_matches = None
    if reference and reference.exists():
        with reference.open() as f:
            earlier = json.load(f)
        assert earlier["source"]["sha256"] == source_hash
        expected = {item["sourceIndex"]: item["id"] for item in earlier["activities"]}
        identity_matches = all(expected[m["sourceIndex"]] == m["id"] for m in movements)
        assert identity_matches
    by_code = collections.defaultdict(list)
    for movement in movements:
        for item in movement["flags"]:
            by_code[item["code"]].append(movement)
    summary = {
        "activityCount": len(movements),
        "byMode": dict(collections.Counter(m["mode"] for m in movements)),
        "rowsWithAnyFlag": sum(bool(m["flags"]) for m in movements),
        "rowsWithWarningOrError": sum(any(f["severity"] in ("warning", "error") for f in m["flags"]) for m in movements),
        "rowsWithError": sum(any(f["severity"] == "error" for f in m["flags"]) for m in movements),
        "excludedRows": 0, "appliedModeCorrections": 0,
        "suggestedModes": dict(collections.Counter(m["suggestedMode"] for m in movements if m["suggestedMode"])),
        "possibleAirTravelCandidates": len(candidates),
        "byFlagCode": {code: {"rowCount": len(items), "byMode": dict(collections.Counter(m["mode"] for m in items))} for code, items in sorted(by_code.items())},
        "countCaution": "One row can have multiple flags. Flag counts are not additive; no flagged row is automatically excluded or corrected.",
    }
    candidates.sort(key=lambda m: (m["possibleAirTravelEvidence"]["bothEndsHavePathSupport"], m["endpointGreatCircleMeters"]), reverse=True)
    shortlist = []
    for m in candidates[:5]:
        shortlist.append({k: m[k] for k in ["id", "stableId", "sourceIndex", "start", "end", "startPoint", "endPoint", "sourceDistanceMeters", "endpointGreatCircleMeters", "durationMinutes", "endpointImpliedSpeedKmh", "candidateProbability", "suggestedMode", "suggestedModeRationale", "suggestionConfirmed", "possibleAirTravelEvidence"]})
    output_data = {
        "schemaVersion": 1,
        "provenance": {"sourceFile": str(source), "sourceSha256": source_hash,
                       "sourceBytes": len(raw), "sourceRecordCount": len(records),
                       "generatedAtUtc": dt.datetime.now(dt.timezone.utc).isoformat(),
                       "script": str(Path(__file__).resolve()), "scriptSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                       "offlineCityFile": args.geonames, "offlineCitySha256": cities_hash,
                       "externalQueries": False, "originalUnchanged": True,
                       "activityIdsMatchEarlierDetailedExtract": identity_matches},
        "definitions": {
            "id": "Matches prior detailed extract: google-activity- plus first 20 SHA-256 hex characters of canonical original record. Source has no native activity id.",
            "stableId": "Full SHA-256 of canonical original record, independent of source row order. A source edit intentionally changes this id.",
            "sourceIndex": "Zero-based position in original flat Timeline array.",
            "rawSource": "The exact parsed source record, retaining original timestamp, coordinate and numeric-string values. File byte-level provenance is its SHA-256.",
            "endpointGreatCircleMeters": "Haversine distance using mean Earth radius 6,371,008.8 m; null for invalid or 0,0 endpoints. Displacement, not a recorded route length.",
            "pointFormat": ["latitude", "longitude"],
            "sourceImpliedSpeedKmh": "Numeric source distance divided by elapsed absolute time.",
            "endpointImpliedSpeedKmh": "Endpoint great-circle displacement divided by elapsed absolute time.",
            "candidateProbability": "Source activity.topCandidate.probability; distinct from optional outer activity.probability.",
            "flags": "Advisory screening results. Error means numerical/physical interpretation is unsafe without review; warning means investigate; info is context. None proves a corrected truth.",
            "excluded": "Always false in this extraction. No source data is excluded, distance replaced or mode correction applied.",
            "suggestedMode": "Only two-sided path-supported flight-like car segments qualify; never confirmed automatically. Could represent mixed ground and air movement.",
            "nearestCities": "Offline nearest-city labels are geography hints; not verified airport names or visited-city claims.",
        },
        "rules": {
            "version": "advisory-v1", "modeSpeedThresholdsKmh": MODE_SPEED_KMH,
            "impossiblePersonalTravelSpeedKmh": 1500,
            "distanceBelowEndpointScreen": {"endpointMinimumMeters": 1000, "sourceToEndpointMaximumRatio": .8},
            "zeroDistanceDisplacementMinimumMeters": 100,
            "sourceDistanceExceedsEndpointScale": {"sourceMinimumMeters": 100000, "sourceToEndpointMinimumRatio": 10, "sourceSpeedMinimumKmh": 200},
            "longDurationMinutes": 1440,
            "flyingSourceMinimumMeters": 50000, "flyingSourceMinimumSpeedKmh": 100,
            "possibleAirTravel": {"sourceMode": "in passenger vehicle", "durationMinutesInclusive": [20, 1080], "endpointMinimumMeters": 150000, "endpointSpeedKmhInclusive": [250, 1100], "requiresNoErrorFlags": True, "suggestedModeRequiresPathWithinMetersOfBothEndpoints": 25000},
            "confidence": "Do not exclude on confidence alone. Older exports can carry zero candidate probabilities for every segment.",
            "distanceRepair": "No automatic great-circle substitution. It can provide a separately labelled estimate only after review; it is not observed flown mileage.",
        },
        "totalsFlags": summary, "strongestPossibleCarToFlightCandidates": shortlist,
        "activities": movements,
    }
    assert hashlib.sha256(source.read_bytes()).hexdigest() == source_hash
    with output.open("x", encoding="utf-8") as f:
        json.dump(output_data, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    assert hashlib.sha256(source.read_bytes()).hexdigest() == source_hash
    print(json.dumps({"output": str(output), "bytes": output.stat().st_size,
                      "totalsFlags": summary,
                      "candidateCities": [{"date": m["start"][:10], "from": m["possibleAirTravelEvidence"]["startNearestCity"], "to": m["possibleAirTravelEvidence"]["endNearestCity"], "suggestedMode": m["suggestedMode"], "endpointKm": round(m["endpointGreatCircleMeters"] / 1000, 1)} for m in shortlist],
                      "originalUnchanged": True, "idsMatchEarlierExtract": identity_matches}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--geonames", required=True)
    parser.add_argument("--detail-reference", default="", help="optional earlier extract whose IDs must match")
    extract(parser.parse_args())
