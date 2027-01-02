"""Plans that follow the roads marked in Traffic Lab, the judge test run, and the Device setup page."""
import json
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from app.db import get_db
from app.main import app
from app.services.sumo_runner import sumo_binary
from app.services.traffic_calibration import emissions_aware_plan, normalize_rois
from app.services.traffic_ops_agent import run_ops_agent

BUSY_EAST = {"north_south_through": {"counts": {"car": 8}}, "east_west_through": {"counts": {"car": 26}}}


def test_the_busier_road_gets_more_green_time():
    plan = emissions_aware_plan(BUSY_EAST, 90)
    north, east = (phase["green_seconds"] for phase in plan["phases"])
    assert plan["optimized"] and plan["cycle_seconds"] == 90 and east > north >= 10
    assert "8 vehicles on the north–south road and 26 on the east–west road" in plan["rationale"]


def test_one_marked_road_is_not_enough_to_choose():
    plan = emissions_aware_plan({"north_south_through": {"counts": {"car": 8}}}, 90)
    assert not plan["optimized"] and "Mark the two roads" in plan["rationale"]


def test_two_areas_can_belong_to_one_road():
    square = [[0, 0], [1, 0], [1, 1]]
    areas = normalize_rois([{"id": "a", "movement": "north_south_through", "polygon": square}, {"id": "b", "movement": "north_south_through", "polygon": square}])
    assert [area["movement"] for area in areas] == ["north_south_through"] * 2


@pytest.mark.skipif(not sumo_binary(), reason="SUMO is not installed")
def test_the_simulation_rewards_a_plan_that_follows_the_traffic():
    report = {"counts": {"car": 34}, "total_vehicles": 34, "mean_vehicles_per_sampled_frame": 7, "approach_demand": BUSY_EAST}
    wait = run_ops_agent(report, use_llm=False)["tool_results"]["run_60_minute_traffic_forecast"]["traffic_comparison"]["average_wait_seconds"]
    assert wait["proposed"] < wait["baseline"] * 0.9


COUNT = {"model": "YOLO11", "source_filename": "clip.mp4", "counts": {"car": 24, "motorbike": 10, "bus": 2, "bicycle": 1}, "total_vehicles": 37, "mean_vehicles_per_sampled_frame": 7, "approach_demand": BUSY_EAST}


def test_no_results_without_a_finished_inspection(client):
    for body in ({}, {"report": None}, {"report": {"counts": {"car": 5}}}, {"report": {**COUNT, "preview_only": True}}, {"report": {**COUNT, "counts": {}}}):
        reply = client.post("/api/v1/traffic-detection/ops-preview", json=body)
        assert reply.status_code == 422 and "plan" not in reply.json()


@pytest.mark.skipif(not sumo_binary(), reason="SUMO is not installed")
def test_judge_run_tries_five_cycles_keeps_the_best_and_saves_nothing(client):
    before = client.get("/api/v1/signals/plans").json()
    body = client.post("/api/v1/traffic-detection/ops-preview", json={"report": COUNT}).json()
    rows = body["simulation"]["cycle_comparison"]
    best = min(rows, key=lambda row: row["average_wait_seconds"])
    assert [row["cycle_seconds"] for row in rows] == [60, 75, 90, 105, 120] and best["chosen"] and sum(row["chosen"] for row in rows) == 1
    assert body["plan"]["cycle_seconds"] == best["cycle_seconds"] and body["plan"]["id"] is None
    assert body["simulation"]["traffic_comparison"]["average_wait_seconds"]["proposed"] == best["average_wait_seconds"]
    assert "inspect_video_evidence" in body["tools"]
    assert client.get("/api/v1/signals/plans").json() == before


@pytest.mark.skipif(not sumo_binary(), reason="SUMO is not installed")
def test_exhaust_falls_when_cars_stand_still_less():
    """The old method multiplied distance by a fixed factor, so less waiting could never show as less CO₂."""
    result = run_ops_agent(COUNT, cycle_seconds=105, use_llm=False)["tool_results"]["run_60_minute_traffic_forecast"]
    assert result["traffic_comparison"]["average_wait_seconds"]["change_percent"] < -5 and result["emissions_comparison"]["change_percent"]["co2_g"] < -2


def test_archived_drafts_leave_the_list(client):
    from app.models import Junction, SignalPlan
    db = next(app.dependency_overrides[get_db]())
    junction = Junction(external_id="archive-test", name="Archive test", latitude=26.8, longitude=80.9)
    db.add(junction)
    db.flush()
    db.add(SignalPlan(public_id="archived-draft", junction_id=junction.id, status="archived", cycle_seconds=90, phases=[]))
    db.commit()
    assert all(plan["public_id"] != "archived-draft" for plan in client.get("/api/v1/signals/plans").json())
    assert client.get("/api/v1/signals/plans?status_filter=archived").json()[0]["public_id"] == "archived-draft"


def test_device_setup_counts_the_simple_node_and_loads_all_of_lucknow(client):
    db = next(app.dependency_overrides[get_db]())
    db.execute(text("CREATE TABLE IF NOT EXISTS field_live (id INTEGER PRIMARY KEY, device_id TEXT, received_at TEXT, payload TEXT)"))
    db.execute(text("INSERT INTO field_live (device_id, received_at, payload) VALUES ('ESP32-one', :t, :p)"), {"t": (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat(), "p": json.dumps({"pm25_ug_m3": 1042, "temperature_c": 21})})
    db.commit()
    overview = client.get("/api/v1/mobile-intelligence/overview").json()
    assert overview["fleet"]["registered"] >= 1 and overview["fleet"]["offline"] >= 1
    node = next(item for item in client.get("/api/v1/mobile-intelligence/vehicles").json()["vehicles"] if item["device_id"] == "ESP32-one")
    assert node["latest_reading"]["pm25_ugm3"] is None and node["location"] is None      # a faulty value is not shown, nor is the place
    assert client.get("/api/v1/mobile-intelligence/coverage?min_latitude=26.75&min_longitude=80.85&max_latitude=26.95&max_longitude=81.05&hours=24&gap_limit=250").status_code == 200
