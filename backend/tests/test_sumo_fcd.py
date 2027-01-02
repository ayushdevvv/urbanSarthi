"""Finding the SUMO program, and saying so honestly when it isn't installed."""
import sys

import pytest

from app.services import sumo_runner


def test_configured_program_is_used_first(tmp_path, monkeypatch):
    program = tmp_path / "sumo"
    program.write_text("placeholder", encoding="utf-8")
    monkeypatch.setenv("SUMO_BINARY", str(program))
    assert sumo_runner.sumo_binary() == str(program)


def test_program_installed_beside_python_is_found(tmp_path, monkeypatch):
    """A system service has no PATH to the virtual environment."""
    (tmp_path / "sumo").write_text("placeholder", encoding="utf-8")
    monkeypatch.setenv("SUMO_BINARY", str(tmp_path / "missing"))
    monkeypatch.setattr(sumo_runner.shutil, "which", lambda name: None)
    monkeypatch.setattr(sys, "executable", str(tmp_path / "python"))
    assert sumo_runner.sumo_binary() == str(tmp_path / "sumo")


def test_no_result_is_invented_without_sumo(monkeypatch):
    monkeypatch.setattr(sumo_runner, "sumo_binary", lambda: None)
    assert sumo_runner.run_native_sumo_simulation("baseline") is None


@pytest.mark.skipif(sumo_runner.sumo_binary() is None, reason="SUMO is not installed")
def test_a_real_run_measures_waiting_and_co2(tmp_path):
    import xml.etree.ElementTree as ET
    straight = sumo_runner._straight_routes(ET.parse(sumo_runner.NETWORK).getroot())
    route_file = tmp_path / "routes.rou.xml"
    sumo_runner._write_routes(route_file, straight["north_south"] + straight["east_west"], 0.5)
    summary = sumo_runner._run_one(sumo_runner.sumo_binary(), sumo_runner.NETWORK, route_file, tmp_path, "check", 1)["summary"]
    assert summary["vehicles_completed"] > 0
    assert summary["avg_trip_waiting_seconds"] >= 0
    assert summary["trip_emissions"]["totals"]["co2_g"] > 0
