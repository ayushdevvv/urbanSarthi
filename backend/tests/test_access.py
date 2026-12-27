"""Sign-in, view-only demo and separate visitors."""
import pytest

from app.core.config import settings

PASSWORD = "a-long-test-password"
ROUTE = {"origin_label": "Charbagh", "destination_label": "Hazratganj", "origin_latitude": 26.83, "origin_longitude": 80.92, "destination_latitude": 26.85, "destination_longitude": 80.95, "mode": "cycling", "distance_meters": 4000, "duration_seconds": 1000}


@pytest.fixture()
def locked(monkeypatch):
    monkeypatch.setattr(settings, "authority_password", PASSWORD)


def test_reading_is_open_and_writing_is_not(client, locked):
    assert client.get("/api/v1/command-center/overview").status_code == 200
    alert = {"title": "Test alert", "description": "Test only", "category": "traffic", "severity": "low"}
    assert client.post("/api/v1/alerts", json=alert).status_code == 401
    assert client.get("/api/v1/admin/users").status_code == 401
    assert client.post("/api/v1/access/login", json={"password": "wrong"}).status_code == 401
    token = client.post("/api/v1/access/login", json={"password": PASSWORD}).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/v1/access/status", headers=headers).json()["signed_in"] is True
    assert client.post("/api/v1/alerts", json=alert, headers=headers).status_code == 201
    assert client.post("/api/v1/alerts", json=alert, headers={"Authorization": f"Bearer {token[:-4]}AAAA"}).status_code == 401


def test_operator_chat_actions_need_sign_in(client, locked):
    body = {"query": "update it", "action_type": "update_incident_status", "action_payload": {"report_id": "INC-2026-ABCDEF", "new_status": "resolved"}}
    assert client.post("/api/v1/agent/authority/chat", json=body).status_code == 401


def test_production_without_password_is_view_only(client, monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    assert client.post("/api/v1/signals/plans", json={}).status_code == 401


def test_trips_are_private_and_saved_on_request(client, locked):
    mine, other = {"X-Visitor-ID": "a" * 32}, {"X-Visitor-ID": "b" * 32}
    first = client.post("/api/v1/trips", json=ROUTE, headers=mine)
    assert first.status_code == 201 and first.json()["distance_meters"] == 4000
    assert first.json()["actual_metrics"]["co2_saved_vs_car_grams"] > 0
    client.post("/api/v1/trips", json=ROUTE, headers=mine)
    assert len(client.get("/api/v1/trips", headers=mine).json()) == 1, "saving twice must not add a copy"
    assert client.get("/api/v1/trips", headers=other).json() == []
    assert client.get("/api/v1/trips").json() == []
    trip = first.json()["id"]
    assert client.delete(f"/api/v1/trips/{trip}", headers=other).status_code == 404
    assert client.delete(f"/api/v1/trips/{trip}", headers=mine).status_code == 204


def test_indian_aqi_bands():
    from app.services.cpcb_aqi import indian_aqi, sub_index
    assert [sub_index("PM2.5", v) for v in (30, 60, 90, 120, 250)] == [50, 100, 200, 300, 400]
    assert sub_index("PM2.5", 61) == 104 and sub_index("PM10", 900) == 500
    result = indian_aqi({"pm25": [100] * 24, "pm10": [180] * 24, "no2": [30] * 24})
    assert result["main_pollutant"] == "PM2.5" and result["category"] == "Poor"
    assert indian_aqi({"no2": [30] * 24}) is None
