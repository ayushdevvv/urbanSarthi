"""Measured before/after results for signal plans.

The twelve preset plans were run in SUMO ahead of time (app/ml/traffic_simulation/
06_compare_signal_plans.py) and are read from a file. A plan someone writes themselves is run
the same way on request, if SUMO is installed on this server. If it is not, we say so: this
module never estimates a result.
"""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import threading
from functools import lru_cache
from pathlib import Path

BASE = Path(__file__).resolve().parents[1] / "ml" / "traffic_simulation"
SCRIPT = BASE / "06_compare_signal_plans.py"
_one_at_a_time = threading.Lock()


class SimulationUnavailable(RuntimeError):
    """SUMO is not installed here, or is busy with another plan."""


@lru_cache(maxsize=1)
def load_comparisons() -> dict:
    return json.loads((BASE / "data" / "signal_comparisons.json").read_text())


def comparison_summaries() -> list[dict]:
    """Every preset with its results, without the playback frames."""
    presets = {item["id"]: item for item in json.loads((BASE / "data" / "signal_presets.json").read_text())}
    return [{
        **{key: value for key, value in plan.items() if key != "frames"},
        "name": presets[plan["id"]]["name"], "cycle_seconds": presets[plan["id"]]["cycle_seconds"], "phases": presets[plan["id"]]["phases"],
    } for plan in load_comparisons()["plans"]]


def sumo_available() -> bool:
    return importlib.util.find_spec("libsumo") is not None


def _timings(phases: list[dict]) -> list[dict]:
    axes: dict[str, dict] = {}
    for phase in phases:
        text = f"{phase.get('movement', '')} {phase.get('name', '')}".lower()
        axis = "north_south" if "north" in text or "south" in text else "east_west" if "east" in text or "west" in text else None
        if axis is None:
            raise ValueError("Each phase must be for north-south or east-west traffic.")
        green, yellow, all_red = (int(float(phase.get(key, default))) for key, default in (("green_seconds", 0), ("yellow_seconds", 3), ("all_red_seconds", 1)))
        slot = axes.setdefault(axis, {"movement": axis, "green_seconds": 0, "yellow_seconds": 0, "all_red_seconds": 0})
        slot["green_seconds"] += green
        slot["yellow_seconds"] = max(slot["yellow_seconds"], yellow)
        slot["all_red_seconds"] = max(slot["all_red_seconds"], all_red)
    if set(axes) != {"north_south", "east_west"}:
        raise ValueError("A plan needs green time for both north-south and east-west traffic.")
    for slot in axes.values():
        if not 7 <= slot["green_seconds"] <= 120:
            raise ValueError("Green time must be between 7 and 120 seconds for each direction.")
        if not 3 <= slot["yellow_seconds"] <= 6 or not 0 <= slot["all_red_seconds"] <= 6:
            raise ValueError("Yellow must be 3 to 6 seconds and all-red 0 to 6 seconds.")
    return [axes["north_south"], axes["east_west"]]


def compare_custom_plan(phases: list[dict], demand: str) -> dict:
    """Run a custom plan and the fixed-time baseline on the same vehicles, three times each."""
    if demand not in load_comparisons()["demand"]:
        raise ValueError("Unknown traffic level.")
    timings = _timings(phases)
    if not sumo_available():
        raise SimulationUnavailable("Custom plans need SUMO on the server, which is not installed here. The twelve preset plans still show their measured results.")
    if not _one_at_a_time.acquire(blocking=False):
        raise SimulationUnavailable("Another plan is being simulated right now. Try again in half a minute.")
    try:
        with tempfile.TemporaryDirectory(prefix="urbansaarthi-plan-") as folder:
            source, target = Path(folder) / "plan.json", Path(folder) / "result.json"
            source.write_text(json.dumps([{"id": "custom", "demand": demand, "phases": timings}]))
            # A separate process, because the SUMO library keeps global state.
            done = subprocess.run([sys.executable, str(SCRIPT), "--plans", str(source), "--out", str(target), "--seeds", "3"], capture_output=True, text=True, timeout=150, check=False)
            if done.returncode != 0 or not target.exists():
                raise SimulationUnavailable("The simulation stopped before it finished. Check the timings and try again.")
            return json.loads(target.read_text())
    except subprocess.TimeoutExpired as exc:
        raise SimulationUnavailable("The simulation took too long. Try a lighter traffic level.") from exc
    finally:
        _one_at_a_time.release()
