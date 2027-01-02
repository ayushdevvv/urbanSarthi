"""The queue forecast is shown next to what the simulation really did afterwards."""
from app.services.traffic_simulation import get_simulation_scenario, get_simulation_snapshot


def test_forecast_covers_an_hour_and_shows_what_really_happened():
    result = get_simulation_scenario(minutes=60, step_minutes=5)
    timeline = result["timeline"]
    assert len(timeline) == 13
    assert all(frame["queue_total"] >= 0 for frame in timeline)
    assert timeline[-1]["recorded_queue_total"] is not None


def test_the_old_scenario_name_changes_nothing():
    """Earlier versions added a made-up percentage for a named scenario."""
    assert get_simulation_scenario(scenario="baseline")["timeline"] == get_simulation_scenario(scenario="adaptive")["timeline"]


def test_snapshot_reports_its_own_accuracy():
    snapshot = get_simulation_snapshot()
    assert snapshot["queue_now"] >= 0 and snapshot["recorded_queue_30min"] >= 0
    assert 0 < snapshot["model_metrics"]["level_accuracy_percent"] <= 100
