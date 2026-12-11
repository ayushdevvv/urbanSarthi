from datetime import datetime, timedelta, timezone

from app.core.config import settings
from app.services.routing import _sort_route_options


def _sample(sequence: int, observed_at: datetime, pm25: float = 96.0):
    return {
        "sequence_number": sequence,
        "observed_at": observed_at.isoformat(),
        "latitude": 26.8467,
        "longitude": 80.9462,
        "pm25": pm25,
        "pm10": max(pm25 + 10, 110.0),
        "temperature_c": 29.1,
        "humidity_percent": 52.0,
        "speed_kmph": 18.0,
        "battery_voltage": 4.9,
        "signal_rssi": -61,
    }


def test_device_provisioning_batch_sync_duplicates_heatmap_and_sensitive_assets(client, monkeypatch):
    monkeypatch.setattr(settings, "iot_admin_key", "test-admin-secret")
    provision = client.post(
        "/api/v1/mobile-intelligence/devices/provision",
        headers={"X-IoT-Admin-Key": "test-admin-secret"},
        json={
            "device_id": "US_TEST_BUS_01",
            "vehicle_id": "BUS-01",
            "vehicle_type": "school_bus",
            "display_name": "School Bus Prototype",
            "sensor_model": "PMS5003",
            "sampling_interval_seconds": 5,
        },
    )
    assert provision.status_code == 201, provision.text
    device_key = provision.json()["credentials"]["device_key"]
    device_headers = {"X-Device-ID": "US_TEST_BUS_01", "X-Device-Key": device_key}

    now = datetime.now(timezone.utc)
    readings = [
        _sample(1, now - timedelta(seconds=15), 96.0),
        _sample(2, now - timedelta(seconds=10), 102.0),
        _sample(3, now - timedelta(seconds=5), 100.0),
        # Offline data is accepted but must not move the live vehicle marker backwards.
        _sample(4, now - timedelta(hours=1), 88.0),
    ]
    uploaded = client.post(
        "/api/v1/mobile-intelligence/telemetry/batch",
        headers=device_headers,
        json={"firmware_version": "prototype-0.1", "batch_id": "test-batch-1", "readings": readings},
    )
    assert uploaded.status_code == 202, uploaded.text
    body = uploaded.json()
    assert body["accepted"] == 4
    assert body["offline_backfill_accepted"] == 1
    assert body["device"]["location"]["latitude"] == 26.8467
    assert body["device"]["latest_reading"]["pm25_ugm3"] == 100.0

    duplicate = client.post(
        "/api/v1/mobile-intelligence/telemetry/batch",
        headers=device_headers,
        json={"readings": [readings[0]]},
    )
    assert duplicate.status_code == 202
    assert duplicate.json()["duplicates_ignored"] == 1
    assert duplicate.json()["accepted"] == 0

    heatmap = client.get("/api/v1/mobile-intelligence/heatmap?hours=2")
    assert heatmap.status_code == 200
    assert heatmap.json()["cells"]
    assert heatmap.json()["cells"][0]["pm25_mean_ugm3"] > 90
    assert heatmap.json()["official_aqi"] is False

    asset = client.post(
        "/api/v1/mobile-intelligence/assets",
        headers={"X-IoT-Admin-Key": "test-admin-secret"},
        json={
            "name": "Prototype School",
            "asset_type": "school",
            "latitude": 26.8467,
            "longitude": 80.9462,
            "radius_m": 500,
        },
    )
    assert asset.status_code == 201, asset.text
    impact = client.get("/api/v1/mobile-intelligence/assets/impact?hours=2")
    assert impact.status_code == 200
    air = impact.json()["assets"][0]["air_quality"]
    assert air["observations"] == 4
    assert air["official_aqi"] is False

    coverage = client.get(
        "/api/v1/mobile-intelligence/coverage",
        params={"min_latitude": 26.846, "min_longitude": 80.946, "max_latitude": 26.849, "max_longitude": 80.949},
    )
    assert coverage.status_code == 200, coverage.text
    assert coverage.json()["total_unobserved_cells"] > 0
    assert coverage.json()["online_sensor_vehicles"] == 1
    assert any(item["recommended_vehicle_id"] == "US_TEST_BUS_01" for item in coverage.json()["unobserved_cells"])

    evaluated = client.post("/api/v1/mobile-intelligence/interventions/evaluate?days=1", headers={"X-IoT-Admin-Key": "test-admin-secret"})
    assert evaluated.status_code == 200
    assert evaluated.json()["interventions_created_or_updated"] >= 1
    interventions = client.get("/api/v1/mobile-intelligence/interventions?status=all")
    assert interventions.status_code == 200
    assert any("PM2.5" in item["title"] for item in interventions.json()["items"])


def test_device_credentials_required_and_device_key_is_rotatable(client, monkeypatch):
    monkeypatch.setattr(settings, "iot_admin_key", "admin")
    created = client.post(
        "/api/v1/mobile-intelligence/devices/provision",
        headers={"X-IoT-Admin-Key": "admin"},
        json={"device_id": "US_ROTATE_01", "vehicle_id": "TEST-02"},
    )
    assert created.status_code == 201
    old_key = created.json()["credentials"]["device_key"]
    no_auth = client.post("/api/v1/mobile-intelligence/telemetry/batch", json={"readings": [_sample(1, datetime.now(timezone.utc))]})
    assert no_auth.status_code == 401

    rotated = client.post(
        "/api/v1/mobile-intelligence/devices/US_ROTATE_01/rotate-key",
        headers={"X-IoT-Admin-Key": "admin"},
    )
    assert rotated.status_code == 200
    assert rotated.json()["device_key"] != old_key
    old_auth = client.post(
        "/api/v1/mobile-intelligence/telemetry/batch",
        headers={"X-Device-ID": "US_ROTATE_01", "X-Device-Key": old_key},
        json={"readings": [_sample(1, datetime.now(timezone.utc))]},
    )
    assert old_auth.status_code == 401


def test_ambulance_profile_always_prioritizes_fastest_and_school_bus_clean_air_weighting():
    routes = [
        {"id": "fast", "duration_seconds": 600, "distance_meters": 5000, "estimated_co2_grams": 900, "pollution_score": 95},
        {"id": "clean", "duration_seconds": 900, "distance_meters": 6500, "estimated_co2_grams": 1000, "pollution_score": 15},
        {"id": "balanced", "duration_seconds": 880, "distance_meters": 6100, "estimated_co2_grams": 850, "pollution_score": 70},
    ]
    assert _sort_route_options(routes, "cleanest", "ambulance")[0]["id"] == "fast"
    school_bus = _sort_route_options(routes, "balanced", "school_bus")
    assert school_bus[0]["id"] == "clean"


def test_measured_mobile_pm25_changes_cleanest_route_vs_fastest(client, monkeypatch):
    from app.services import routing

    monkeypatch.setattr(settings, "iot_admin_key", "route-admin")
    device = client.post(
        "/api/v1/mobile-intelligence/devices/provision",
        headers={"X-IoT-Admin-Key": "route-admin"},
        json={"device_id": "US_ROUTE_TEST", "vehicle_id": "TEST-ROUTE-01"},
    )
    assert device.status_code == 201, device.text
    headers = {
        "X-Device-ID": "US_ROUTE_TEST",
        "X-Device-Key": device.json()["credentials"]["device_key"],
    }

    # Three realistic, diverging mapped corridors share only their end points.
    corridors = [
        {
            "id": "fast-corridor", "duration_seconds": 600, "distance_meters": 3200,
            "estimated_co2_grams": 700, "pm25": 115.0,
            "geometry": {"type": "LineString", "coordinates": [[80.9462, 26.8467], [80.9600, 26.8560], [80.9750, 26.8650]]},
        },
        {
            "id": "clean-corridor", "duration_seconds": 880, "distance_meters": 3900,
            "estimated_co2_grams": 820, "pm25": 12.0,
            "geometry": {"type": "LineString", "coordinates": [[80.9462, 26.8467], [80.9600, 26.8660], [80.9750, 26.8650]]},
        },
        {
            "id": "middle-corridor", "duration_seconds": 720, "distance_meters": 3500,
            "estimated_co2_grams": 760, "pm25": 58.0,
            "geometry": {"type": "LineString", "coordinates": [[80.9462, 26.8467], [80.9600, 26.8460], [80.9750, 26.8650]]},
        },
    ]
    readings = []
    sequence = 1
    now = datetime.now(timezone.utc)
    for corridor in corridors:
        (lon1, lat1), (lon2, lat2), (lon3, lat3) = corridor["geometry"]["coordinates"]
        for (a_lon, a_lat), (b_lon, b_lat) in [((lon1, lat1), (lon2, lat2)), ((lon2, lat2), (lon3, lat3))]:
            for step in range(1, 9):
                ratio = step / 9
                readings.append({
                    "sequence_number": sequence,
                    "observed_at": (now - timedelta(seconds=180 - sequence)).isoformat(),
                    "latitude": a_lat + (b_lat - a_lat) * ratio,
                    "longitude": a_lon + (b_lon - a_lon) * ratio,
                    "pm25": corridor["pm25"], "pm10": corridor["pm25"] + 15,
                    "temperature_c": 28, "humidity_percent": 55,
                })
                sequence += 1
    uploaded = client.post(
        "/api/v1/mobile-intelligence/telemetry/batch",
        headers=headers,
        json={"readings": readings},
    )
    assert uploaded.status_code == 202, uploaded.text
    assert uploaded.json()["accepted"] == len(readings)

    def fake_network_routes(mode, origin, dest, preference="balanced"):
        result = []
        for corridor in corridors:
            route = {key: corridor[key] for key in ("duration_seconds", "distance_meters", "estimated_co2_grams", "geometry")}
            route.update({
                "label": corridor["id"], "mode": mode, "traffic_delay_seconds": 0,
                "pollution_score": None, "estimated_aqi": None, "transfers": 0,
                "provider": "test-road-network", "data_quality": "road-network-route",
                "itinerary": {}, "warnings": [],
            })
            if corridor["id"] == "fast-corridor":
                route["preference_match"] = preference
            result.append(route)
        return result

    monkeypatch.setattr(routing, "_network_routes", fake_network_routes)
    base = {
        "origin_latitude": 26.8467, "origin_longitude": 80.9462,
        "destination_latitude": 26.8650, "destination_longitude": 80.9750,
        "modes": ["driving"],
    }
    fastest = client.post("/api/v1/routing/plan", json={**base, "preference": "fastest"})
    cleanest = client.post("/api/v1/routing/plan", json={**base, "preference": "cleanest"})
    assert fastest.status_code == 200, fastest.text
    assert cleanest.status_code == 200, cleanest.text
    assert fastest.json()["routes"][0]["duration_seconds"] == 600
    assert fastest.json()["routes"][0]["label"] == "Fastest route"
    assert cleanest.json()["routes"][0]["duration_seconds"] == 880
    selected_exposure = cleanest.json()["routes"][0]["itinerary"]["mobile_air_quality_exposure"]
    assert selected_exposure["available"] is True
    assert selected_exposure["average_pm25_ugm3"] < 25
    assert cleanest.json()["decision_intelligence"]["mobile_measurements_used"] is True

    school_bus = client.post(
        "/api/v1/routing/plan",
        json={**base, "preference": "balanced", "journey_profile": "school_bus"},
    )
    assert school_bus.status_code == 200, school_bus.text
    assert school_bus.json()["routes"][0]["duration_seconds"] == 880
    assert school_bus.json()["decision_intelligence"]["profile_policy"] == "profile_weighted_balanced"

    ambulance = client.post(
        "/api/v1/routing/plan",
        json={**base, "preference": "cleanest", "journey_profile": "ambulance"},
    )
    assert ambulance.status_code == 200, ambulance.text
    assert ambulance.json()["routes"][0]["duration_seconds"] == 600
    assert ambulance.json()["decision_intelligence"]["ranking_preference"] == "fastest"
