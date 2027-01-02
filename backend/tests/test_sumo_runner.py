"""Making the SUMO inputs: the same traffic for every plan, and the plan's own green times."""
import xml.etree.ElementTree as ET

from app.services.sumo_runner import NETWORK, _cycle_of, _patch_signal_cycles, _percent_delta, _straight_routes, _write_routes

PHASES = [
    {"movement": "north_south", "green_seconds": 50, "yellow_seconds": 3, "all_red_seconds": 1},
    {"movement": "east_west", "green_seconds": 30, "yellow_seconds": 3, "all_red_seconds": 1},
]


def _routes():
    straight = _straight_routes(ET.parse(NETWORK).getroot())
    return straight["north_south"] + straight["east_west"]


def test_every_plan_meets_the_same_traffic(tmp_path):
    first, second = tmp_path / "one.xml", tmp_path / "two.xml"
    _write_routes(first, _routes(), 1.0)
    _write_routes(second, _routes(), 1.0)
    assert first.read_bytes() == second.read_bytes()


def test_grid_has_roads_in_both_directions():
    straight = _straight_routes(ET.parse(NETWORK).getroot())
    assert straight["north_south"] and straight["east_west"]


def test_plan_changes_the_green_times_of_every_signal(tmp_path):
    target = tmp_path / "plan.net.xml"
    _patch_signal_cycles(NETWORK, target, PHASES)
    signals = [logic for logic in ET.parse(target).getroot().findall("tlLogic") if len(logic.findall("phase")) == 6]
    assert len(signals) == 16
    for logic in signals:
        assert [float(phase.get("duration")) for phase in logic.findall("phase")] == [50, 3, 1, 30, 3, 1]


def test_cycle_counts_green_yellow_and_all_red():
    assert _cycle_of(PHASES) == 88


def test_percent_change_never_divides_by_zero():
    assert _percent_delta(0, 5) is None
    assert _percent_delta(50, 40) == -20
