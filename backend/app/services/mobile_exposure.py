"""Route-level mobile PM exposure estimates from geotagged vehicle telemetry.

These are indicative, sensor-derived PM2.5 exposure comparisons, not official CPCB
AQI values, personal dosimetry, or regulatory compliance measurements.
"""
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from math import cos, exp, floor, radians
from statistics import mean
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import MobileTelemetry
from app.services.common import haversine_m, utc_now

GRID_DEGREES = 0.001


def grid_cell_id(latitude: float, longitude: float) -> str:
    return f"{floor(latitude / GRID_DEGREES)}:{floor(longitude / GRID_DEGREES)}"


def grid_cell_center(cell_id: str) -> tuple[float, float]:
    lat_i, lon_i = (int(part) for part in cell_id.split(":"))
    return ((lat_i + 0.5) * GRID_DEGREES, (lon_i + 0.5) * GRID_DEGREES)


def _route_sample_points(coordinates: list) -> list[tuple[float, float]]:
    """Sample a GeoJSON LineString at roughly 250 m intervals."""
    points = [(float(pair[1]), float(pair[0])) for pair in coordinates if isinstance(pair, (list, tuple)) and len(pair) >= 2]
    if len(points) < 2:
        return points
    # Geometry from OSM providers can contain thousands of vertices; cap work while
    # preserving a regular distance-based sample along the route.
    segment_lengths = [haversine_m(a[0], a[1], b[0], b[1]) for a, b in zip(points, points[1:])]
    total = sum(segment_lengths)
    if total <= 0:
        return [points[0]]
    step = max(150.0, total / 48.0)
    targets = [0.0]
    d = step
    while d < total and len(targets) < 49:
        targets.append(d)
        d += step
    targets.append(total)
    samples: list[tuple[float, float]] = []
    segment_index = 0
    traversed = 0.0
    for target in targets:
        while segment_index < len(segment_lengths) - 1 and traversed + segment_lengths[segment_index] < target:
            traversed += segment_lengths[segment_index]
            segment_index += 1
        length = segment_lengths[segment_index]
        ratio = 0.0 if length <= 0 else max(0.0, min(1.0, (target - traversed) / length))
        a, b = points[segment_index], points[segment_index + 1]
        samples.append((a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio))
    return samples


def _index_by_grid(rows: list[MobileTelemetry]) -> dict[str, list[MobileTelemetry]]:
    indexed: dict[str, list[MobileTelemetry]] = defaultdict(list)
    for row in rows:
        indexed[row.cell_id].append(row)
    return indexed


def _nearby_candidates(indexed: dict[str, list[MobileTelemetry]], latitude: float, longitude: float):
    lat_i = floor(latitude / GRID_DEGREES)
    lon_i = floor(longitude / GRID_DEGREES)
    for dlat in (-1, 0, 1):
        for dlon in (-1, 0, 1):
            yield from indexed.get(f"{lat_i + dlat}:{lon_i + dlon}", [])


def _estimate_at_point(indexed, latitude: float, longitude: float, now: datetime, radius_m: float):
    weighted_values: list[tuple[float, float, MobileTelemetry]] = []
    observations = 0
    calibrated = 0
    newest = None
    for row in _nearby_candidates(indexed, latitude, longitude):
        distance = haversine_m(latitude, longitude, row.latitude, row.longitude)
        if distance > radius_m:
            continue
        observed = row.observed_at
        if observed.tzinfo is None:
            observed = observed.replace(tzinfo=timezone.utc)
        age_seconds = max(0.0, (now - observed).total_seconds())
        # Time decay avoids allowing a yesterday's measurement to dominate a new trip.
        time_weight = exp(-age_seconds / (45.0 * 60.0))
        distance_weight = 1.0 / (1.0 + distance / 75.0)
        quality_weight = max(0.05, min(1.0, row.quality_score / 100.0))
        weight = time_weight * distance_weight * quality_weight
        if weight <= 0.015:
            continue
        weighted_values.append((float(row.pm25_corrected), weight, row))
        observations += 1
        calibrated += int(row.calibration_status == "reference_calibrated")
        if newest is None or observed > newest:
            newest = observed
    if not weighted_values:
        return None
    value = sum(pm * weight for pm, weight, _ in weighted_values) / sum(weight for _, weight, _ in weighted_values)
    return value, observations, calibrated, newest


def enrich_routes_with_mobile_exposure(db: Session, routes: list[dict]) -> dict:
    """Attach measured route exposure where fresh mobile observations cover it."""
    all_points: list[tuple[float, float]] = []
    for route in routes:
        coords = ((route.get("geometry") or {}).get("coordinates") or [])
        all_points.extend((float(p[1]), float(p[0])) for p in coords if isinstance(p, (list, tuple)) and len(p) >= 2)
    if not all_points:
        return {"available": False, "reason": "No road geometry is available for mobile exposure sampling."}
    padding_lat = settings.mobile_route_radius_m / 111_000.0 + 0.002
    mean_lat = mean(point[0] for point in all_points)
    padding_lon = settings.mobile_route_radius_m / max(1.0, 111_000.0 * abs(cos(radians(mean_lat)))) + 0.002
    cutoff = utc_now() - timedelta(minutes=settings.mobile_route_fresh_minutes)
    query = (
        select(MobileTelemetry)
        .where(
            MobileTelemetry.observed_at >= cutoff,
            MobileTelemetry.quality_score >= 50,
            MobileTelemetry.latitude.between(min(p[0] for p in all_points) - padding_lat, max(p[0] for p in all_points) + padding_lat),
            MobileTelemetry.longitude.between(min(p[1] for p in all_points) - padding_lon, max(p[1] for p in all_points) + padding_lon),
        )
        .order_by(MobileTelemetry.observed_at.desc())
        .limit(settings.mobile_route_max_samples)
    )
    rows = list(db.scalars(query))
    if not settings.mobile_allow_uncalibrated_routing:
        rows = [row for row in rows if row.calibration_status == "reference_calibrated"]
    indexed = _index_by_grid(rows)
    covered_routes = 0
    route_coverages: list[float] = []
    route_exposures: list[float] = []
    for route in routes:
        coords = ((route.get("geometry") or {}).get("coordinates") or [])
        points = _route_sample_points(coords)
        if len(points) < 2:
            continue
        values = []
        observation_count = 0
        calibrated_count = 0
        newest = None
        covered_points = 0
        for lat, lon in points:
            estimate = _estimate_at_point(indexed, lat, lon, datetime.now(timezone.utc), float(settings.mobile_route_radius_m))
            if estimate is None:
                continue
            pm25, count, calibrated, seen_at = estimate
            values.append(pm25)
            observation_count += count
            calibrated_count += calibrated
            covered_points += 1
            if newest is None or (seen_at and seen_at > newest):
                newest = seen_at
        coverage = covered_points / max(1, len(points))
        route_coverages.append(coverage)
        if not values or coverage < 0.15:
            route.setdefault("warnings", []).append("Mobile sensor coverage is insufficient on this route; no live PM2.5 exposure score is assigned.")
            route.setdefault("itinerary", {})["mobile_air_quality_exposure"] = {
                "available": False,
                "coverage_percent": round(coverage * 100, 1),
                "sample_points": len(points),
                "covered_sample_points": covered_points,
                "source": "bus-mounted mobile sensor network",
                "note": "No live exposure score is inferred for unmonitored road sections.",
            }
            continue
        average_pm25 = mean(values)
        peak_pm25 = max(values)
        confidence = min(0.95, coverage * 0.75 + min(0.20, observation_count / 250.0))
        if calibrated_count == 0:
            confidence *= 0.65
        exposure_ugm3_hours = average_pm25 * (float(route.get("duration_seconds") or 0) / 3600.0)
        route["pollution_score"] = round(min(100.0, average_pm25), 2)
        route["itinerary"] = {
            **(route.get("itinerary") or {}),
            "mobile_air_quality_exposure": {
                "available": True,
                "average_pm25_ugm3": round(average_pm25, 2),
                "peak_sampled_pm25_ugm3": round(peak_pm25, 2),
                "estimated_exposure_ugm3_hours": round(exposure_ugm3_hours, 3),
                "coverage_percent": round(coverage * 100, 1),
                "sample_points": len(points),
                "covered_sample_points": covered_points,
                "sensor_observations_used": observation_count,
                "reference_calibrated_share_percent": round(calibrated_count / max(1, observation_count) * 100, 1),
                "confidence": round(confidence, 2),
                "latest_observation_at": newest.isoformat() if newest else None,
                "source": "bus-mounted mobile sensor network",
                "metric": "distance-sampled PM2.5 concentration and journey-duration exposure proxy",
                "official_aqi": False,
                "note": "Indicative sensor-derived comparison, not CPCB AQI, regulatory monitoring, or personal dosimetry.",
            },
        }
        if calibrated_count == 0:
            route["warnings"] = list(route.get("warnings") or []) + ["Mobile readings are from uncalibrated/collocated sensors; treat the route exposure estimate as indicative until reference calibration is completed."]
        if coverage < 0.6:
            route["warnings"] = list(route.get("warnings") or []) + ["This route has partial mobile sensor coverage. Unmonitored sections are not represented as measured clean air."]
        covered_routes += 1
        route_exposures.append(average_pm25)
    return {
        "available": covered_routes > 0,
        "freshness_minutes": settings.mobile_route_fresh_minutes,
        "sensor_observation_count": len(rows),
        "covered_route_count": covered_routes,
        "route_coverage_percent": round(mean(route_coverages) * 100, 1) if route_coverages else 0.0,
        "mean_route_pm25_ugm3": round(mean(route_exposures), 2) if route_exposures else None,
        "calibration_policy": "uncalibrated readings included but explicitly downgraded" if settings.mobile_allow_uncalibrated_routing else "reference-calibrated readings only",
    }
