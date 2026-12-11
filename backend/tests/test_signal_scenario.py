from __future__ import annotations

from app.services.signal_scenario import _sumo_edge_axes, apply_signal_plan_to_scenario
from app.services.traffic_simulation import get_simulation_scenario


def _plan(ns_green: int, ew_green: int, name: str) -> dict:
    phases = [
        {"name": "North South", "movement": "north_south", "green_seconds": ns_green, "yellow_seconds": 3, "all_red_seconds": 1},
        {"name": "East West", "movement": "east_west", "green_seconds": ew_green, "yellow_seconds": 3, "all_red_seconds": 1},
    ]
    return {
        "id": name, "name": name, "plan_type": "manual", "junction_id": 12,
        "cycle_seconds": sum(p["green_seconds"] + p["yellow_seconds"] + p["all_red_seconds"] for p in phases),
        "phases": phases,
    }


def test_sumo_edges_are_classified_by_road_orientation():
    axes = _sumo_edge_axes()
    assert len(axes) == 80
    assert axes["A0A1"] == "NS"
    assert axes["A0B0"] == "EW"


def test_different_digital_twin_plans_change_directional_forecast_data():
    baseline = get_simulation_scenario(minutes=60, step_minutes=5, scenario="baseline")
    ns_plan = apply_signal_plan_to_scenario(baseline, _plan(50, 6, "north-south-priority"))
    ew_plan = apply_signal_plan_to_scenario(baseline, _plan(6, 50, "east-west-priority"))

    assert ns_plan["signal_plan"]["green_share_percent"]["NS"] > ns_plan["signal_plan"]["green_share_percent"]["EW"]
    assert ew_plan["signal_plan"]["green_share_percent"]["EW"] > ew_plan["signal_plan"]["green_share_percent"]["NS"]
    assert ns_plan["timeline"][-1]["queue_total"] != ew_plan["timeline"][-1]["queue_total"]
    assert ns_plan["timeline"][-1]["roads"] != ew_plan["timeline"][-1]["roads"]
    assert ns_plan["signal_plan"]["name"] == "north-south-priority"
    assert ew_plan["signal_plan"]["name"] == "east-west-priority"


def test_plan_scenario_api_accepts_applied_digital_twin_plan(client):
    plan = _plan(42, 18, "API signal plan")
    response = client.post("/api/v1/traffic/simulation/plan-scenario", json={
        "minutes": 60,
        "step_minutes": 5,
        "scenario": "baseline",
        "signal_plan": plan,
    })
    assert response.status_code == 200, response.text
    result = response.json()
    assert len(result["timeline"]) == 13
    assert result["signal_plan"]["name"] == "API signal plan"
    assert result["signal_plan"]["cycle_seconds"] == plan["cycle_seconds"]
    assert result["scenario"] == "signal_plan"
