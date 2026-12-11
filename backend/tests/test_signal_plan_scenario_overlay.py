from app.api import traffic as traffic_api


def _baseline_scenario():
    return {
        "mode": "trained_model_scenario",
        "scenario": "baseline",
        "duration_minutes": 60,
        "summary": {"queue_start": 100, "queue_end": 100, "queue_change_percent": 0.0, "road_count": 1, "heavy_roads_start": 1, "heavy_roads_end": 1},
        "timeline": [
            {"minute": 0, "queue_total": 100, "heavy_roads": 1, "moderate_roads": 0, "free_roads": 0, "roads": [{"road": "A", "queue": 100.0, "level": "Heavy", "vehicles": 50}]},
            {"minute": 60, "queue_total": 100, "heavy_roads": 1, "moderate_roads": 0, "free_roads": 0, "roads": [{"road": "A", "queue": 100.0, "level": "Heavy", "vehicles": 50}]},
        ],
        "notes": [],
    }


def test_selected_signal_plan_changes_scenario_timeline_and_keeps_caveat(client, monkeypatch):
    monkeypatch.setattr(traffic_api, "get_simulation_scenario", lambda **kwargs: _baseline_scenario())
    response = client.post(
        "/api/v1/traffic/simulation/plan-scenario",
        json={
            "minutes": 60,
            "step_minutes": 5,
            "scenario": "baseline",
            "signal_plan": {
                "name": "Priority split",
                "phases": [
                    {"name": "North South", "movement": "north_south", "green_seconds": 80, "yellow_seconds": 3, "all_red_seconds": 1, "demand_weight": 9},
                    {"name": "East West", "movement": "east_west", "green_seconds": 20, "yellow_seconds": 3, "all_red_seconds": 1, "demand_weight": 1},
                ],
            },
        },
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["signal_plan"]["phase_count"] == 2
    assert body["timeline"][0]["queue_total"] == 100
    assert body["timeline"][-1]["queue_total"] < 100
    assert body["summary"]["queue_end"] == body["timeline"][-1]["queue_total"]
    assert any("not a SUMO run" in note for note in body["notes"])


def test_signal_plan_overlay_rejects_missing_or_invalid_plan(client):
    response = client.post(
        "/api/v1/traffic/simulation/plan-scenario",
        json={"minutes": 60, "signal_plan": {"phases": [{"green_seconds": 20}]}},
    )
    assert response.status_code == 422
