"""Signal plan effects are measured in SUMO, never assumed."""
import pytest

from app.services import signal_comparison

PLAN = {"phases": [{"movement": "north_south", "green_seconds": 34, "yellow_seconds": 3, "all_red_seconds": 1}, {"movement": "east_west", "green_seconds": 22, "yellow_seconds": 3, "all_red_seconds": 1}]}


def test_twelve_presets_with_consistent_results(client):
    body = client.get("/api/v1/traffic/simulation/signal-plans").json()
    assert len(body["plans"]) == 12
    for plan in body["plans"]:
        before, after = plan["baseline"]["avg_wait_s"], plan["plan"]["avg_wait_s"]
        assert plan["change_percent"]["avg_wait_s"] == pytest.approx((after - before) / before * 100, abs=0.1)
        assert plan["unfinished"] == 0
    assert any(plan["change_percent"]["avg_wait_s"] > 0 for plan in body["plans"]), "plans that make things worse must be shown"


def test_playback_queue_never_exceeds_vehicles(client):
    body = client.get("/api/v1/traffic/simulation/signal-plans?include_playback=true").json()
    assert len(body["roads"]) == 80
    for plan in body["plans"]:
        for frames in (plan["frames"]["plan"], body["baseline_frames"][plan["demand"]][str(plan["playback_seed"])]):
            assert [f["minute"] for f in frames] == list(range(0, 61, 5))
            assert all(0 <= q <= v for f in frames for q, v in f["roads"])


def test_custom_plan_without_sumo_says_so(client, monkeypatch):
    monkeypatch.setattr(signal_comparison, "sumo_available", lambda: False)
    response = client.post("/api/v1/traffic/simulation/plan-scenario", json={"signal_plan": PLAN})
    assert response.status_code == 503 and "SUMO" in response.json()["detail"]


def test_bad_plan_is_rejected(client):
    assert client.post("/api/v1/traffic/simulation/plan-scenario", json={"signal_plan": {"phases": [{"green_seconds": 20}]}}).status_code == 422


@pytest.mark.skipif(not signal_comparison.sumo_available(), reason="SUMO is not installed")
def test_custom_plan_really_runs(client):
    body = client.post("/api/v1/traffic/simulation/plan-scenario", json={"signal_plan": PLAN, "demand": "light"}).json()
    assert body["runs_per_arm"] == 3 and body["plans"][0]["baseline"]["avg_wait_s"] > 0


def test_forecast_starts_before_the_jam_and_shows_what_happened(client):
    body = client.get("/api/v1/traffic/simulation/scenario").json()
    first, last = body["timeline"][0], body["timeline"][-1]
    assert first["queue_total"] == first["recorded_queue_total"] < last["recorded_queue_total"]
