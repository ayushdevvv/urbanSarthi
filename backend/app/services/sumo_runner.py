"""Optional native SUMO runner for the bundled synthetic grid network.

When the SUMO CLI is installed, run a real 3,600-second traffic simulation using
explicit synthetic flows on the supplied grid network. The uploaded video does not
geospatially identify edges, so the report controls scenario context, not map matching.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from app.services.emissions import normalize_vehicle_counts
from app.services.traffic_calibration import counts_by_road

BASE = Path(__file__).resolve().parents[1] / "ml" / "traffic_simulation"
NETWORK = BASE / "data" / "grid.net.xml"
DURATION_SECONDS = 3600
STEP_SECONDS = 300
DRAIN_SECONDS = 5400        # extra time so every vehicle finishes and all its waiting and emissions are counted
RUNS = 3                    # every plan meets the same three sets of randomly arriving vehicles
# The same engine classes as Signal Plans (06_compare_signal_plans.py), so both pages measure CO₂ the same way.
EMISSION_CLASS = {
    "car": "HBEFA4/PC_petrol_Euro-6ab", "motorbike": "HBEFA4/MC_4S_le250cc_Euro-4", "bus": "HBEFA4/UBus_Std_gt15-18t_Euro-VI_A-C",
    "truck": "HBEFA4/RT_le7.5t_Euro-VI_A-C", "bicycle": "Zero/default",
}
POLLUTANTS = {"co2_g": "CO2_abs", "nox_g": "NOx_abs", "pm_g": "PMx_abs", "co_g": "CO_abs"}


def sumo_binary() -> str | None:
    configured = os.getenv("SUMO_BINARY", "").strip()
    if not configured:
        try:
            from app.core.config import settings
            configured = settings.sumo_binary.strip()
        except Exception:
            configured = ""
    if configured and Path(configured).exists():
        return configured
    # `pip install eclipse-sumo` puts the program next to Python, which a system service has no PATH to.
    beside_python = Path(sys.executable).parent / "sumo"
    return shutil.which("sumo") or shutil.which("sumo.exe") or (str(beside_python) if beside_python.exists() else None)


def _routes_from_network(network_root: ET.Element, wanted: int = 8) -> list[list[str]]:
    edges = {edge.get("id"): edge for edge in network_root.findall("edge") if edge.get("function") != "internal" and edge.get("id")}
    # The supplied network names its perimeter connectors left*, right*, top* and bottom*.
    def outer(node: str | None) -> bool:
        value = (node or "").lower()
        return value.startswith(("left", "right", "top", "bottom"))

    entries = [eid for eid, edge in edges.items() if outer(edge.get("from")) and not outer(edge.get("to"))]
    exits = {eid for eid, edge in edges.items() if not outer(edge.get("from")) and outer(edge.get("to"))}
    transitions: dict[str, list[str]] = {eid: [] for eid in edges}
    for conn in network_root.findall("connection"):
        source, target = conn.get("from"), conn.get("to")
        if source in edges and target in edges:
            transitions[source].append(target)

    found: list[list[str]] = []
    used_exits: set[str] = set()
    for entry in sorted(entries):
        start_boundary = edges[entry].get("from")
        queue = deque([(entry, [entry])])
        seen = {entry}
        best = None
        while queue:
            current, route = queue.popleft()
            if current in exits and len(route) >= 4 and current not in used_exits and edges[current].get("to") != start_boundary:
                best = route
                break
            for next_edge in transitions.get(current, []):
                if next_edge in seen:
                    continue
                seen.add(next_edge)
                queue.append((next_edge, route + [next_edge]))
        if best:
            found.append(best)
            used_exits.add(best[-1])
            if len(found) >= wanted:
                break
    # Guarantee route diversity by allowing exit reuse only if necessary.
    if len(found) < 4:
        for entry in sorted(entries):
            queue = deque([(entry, [entry])]); seen = {entry}; best = None
            while queue:
                current, route = queue.popleft()
                if current in exits and len(route) >= 4:
                    best = route; break
                for nxt in transitions.get(current, []):
                    if nxt not in seen:
                        seen.add(nxt); queue.append((nxt, route + [nxt]))
            if best and best not in found:
                found.append(best)
            if len(found) >= wanted: break
    if len(found) < 4:
        raise RuntimeError("The bundled SUMO grid did not yield enough valid through routes")
    return found


def _straight_routes(network_root: ET.Element) -> dict[str, list[list[str]]]:
    """Every road straight across the grid, grouped into north-south and east-west."""
    opposite = {"bottom": "top", "top": "bottom", "left": "right", "right": "left"}
    edges = [edge for edge in network_root.findall("edge") if edge.get("function") != "internal"]
    leaving: dict[str, list[ET.Element]] = {}
    for edge in edges:
        leaving.setdefault(edge.get("from"), []).append(edge)
    roads: dict[str, list[list[str]]] = {"north_south": [], "east_west": []}
    for edge in edges:
        side = next((name for name in opposite if (edge.get("from") or "").startswith(name)), None)
        if side is None:
            continue
        goal = opposite[side] + edge.get("from")[len(side):]
        queue, seen = deque([(edge.get("to"), [edge.get("id")])]), {edge.get("from")}
        while queue:
            node, route = queue.popleft()
            if node == goal:
                roads["north_south" if side in ("bottom", "top") else "east_west"].append(route)
                break
            if node in seen or node.startswith(tuple(opposite)):
                continue
            seen.add(node)
            queue.extend((step.get("to"), [*route, step.get("id")]) for step in leaving.get(node, []))
    return roads


def _road_shares(report: dict[str, Any] | None) -> dict[str, float] | None:
    """How the counted traffic splits between the two roads, if they were marked on the picture."""
    counts = {name: sum(values.values()) for name, values in counts_by_road((report or {}).get("approach_demand")).items()}
    total = sum(counts.values())
    return {name: count / total for name, count in counts.items()} if total and len(counts) == 2 and all(counts.values()) else None


def _patch_signal_cycles(source: Path, destination: Path, proposed_phases: list[dict[str, Any]] | None) -> None:
    tree = ET.parse(source)
    root = tree.getroot()
    phases = proposed_phases or []
    if len(phases) >= 4:
        ns_weight = max(1, int(phases[0].get("green_seconds", 19)) + int(phases[2].get("green_seconds", 19)))
        ew_weight = max(1, int(phases[1].get("green_seconds", 18)) + int(phases[3].get("green_seconds", 18)))
        target_cycle = sum(int(item.get("green_seconds", 18)) + int(item.get("yellow_seconds", 3)) + int(item.get("all_red_seconds", 1)) for item in phases)
    elif len(phases) >= 2:
        ns_weight = max(1, int(phases[0].get("green_seconds", 42)))
        ew_weight = max(1, int(phases[1].get("green_seconds", 42)))
        target_cycle = ns_weight + ew_weight + int(phases[0].get("yellow_seconds", 3)) + int(phases[1].get("yellow_seconds", 3)) + int(phases[0].get("all_red_seconds", 1)) + int(phases[1].get("all_red_seconds", 1))
    else:
        ns_weight = ew_weight = 1
        target_cycle = 90
    yellow_ns = max(3, int(phases[0].get("yellow_seconds", 3))) if phases else 3
    yellow_ew = max(3, int(phases[1].get("yellow_seconds", 3))) if len(phases) > 1 else 3
    all_red_ns = max(1, int(phases[0].get("all_red_seconds", 1))) if phases else 1
    all_red_ew = max(1, int(phases[1].get("all_red_seconds", 1))) if len(phases) > 1 else 1
    green_budget = max(16, target_cycle - yellow_ns - yellow_ew - all_red_ns - all_red_ew)
    weight_sum = ns_weight + ew_weight
    green_ns = max(8, round(green_budget * ns_weight / weight_sum))
    green_ew = max(8, green_budget - green_ns)
    # The supplied network exposes two axis-wide stages (north/south, east/west),
    # not four calibrated turning groups. Aggregate the UI draft by axis and explicitly
    # insert all-red clearance between opposing green stages. The cycle still sums to the
    # proposed cycle duration; phase-level turn separation is not claimed.
    for logic in root.findall("tlLogic"):
        current = logic.findall("phase")
        if len(current) < 4:
            continue
        ns_green_state = current[0].get("state", "")
        ns_yellow_state = current[1].get("state", "")
        ew_green_state = current[2].get("state", "")
        ew_yellow_state = current[3].get("state", "")
        state_size = max(len(ns_green_state), len(ns_yellow_state), len(ew_green_state), len(ew_yellow_state))
        all_red_state = "r" * state_size
        for phase in current:
            logic.remove(phase)
        for duration, state in (
            (green_ns, ns_green_state), (yellow_ns, ns_yellow_state), (all_red_ns, all_red_state),
            (green_ew, ew_green_state), (yellow_ew, ew_yellow_state), (all_red_ew, all_red_state),
        ):
            ET.SubElement(logic, "phase", {"duration": str(duration), "state": state})
    tree.write(destination, encoding="utf-8", xml_declaration=True)


def _vehicle_mix_from_report(report: dict[str, Any] | None) -> dict[str, float]:
    counts = normalize_vehicle_counts((report or {}).get("counts") or {})
    total = sum(counts.values())
    if total <= 0:
        return {"car": 1.0}
    return {key: value / total for key, value in counts.items() if value > 0}


def _write_routes(route_path: Path, routes: list[list[str]], demand_multiplier: float, report: dict[str, Any] | None = None, shares: list[float] | None = None) -> dict[str, float]:
    """Vehicles arriving at random, in the proportions the camera counted. Evenly spaced arrivals would favour some cycle lengths by luck."""
    root = ET.Element("routes")
    type_specs = {
        "car": {"vClass": "passenger", "length": "5.0", "minGap": "2.5", "maxSpeed": "13.9", "accel": "2.6", "decel": "4.5"},
        "motorbike": {"vClass": "motorcycle", "length": "2.2", "minGap": "1.0", "maxSpeed": "16.7", "accel": "3.0", "decel": "4.5"},
        "bus": {"vClass": "bus", "length": "12.0", "minGap": "2.5", "maxSpeed": "11.1", "accel": "1.2", "decel": "4.0"},
        "truck": {"vClass": "truck", "length": "9.0", "minGap": "2.5", "maxSpeed": "11.1", "accel": "1.3", "decel": "4.0"},
        "bicycle": {"vClass": "bicycle", "length": "1.8", "minGap": "0.5", "maxSpeed": "5.5", "accel": "1.0", "decel": "2.0"},
    }
    mix = _vehicle_mix_from_report(report)
    active_mix = {key: mix.get(key, 0.0) for key in type_specs if mix.get(key, 0.0) > 0}
    if not active_mix:
        active_mix = {"car": 1.0}
    for vehicle_type in active_mix:
        ET.SubElement(root, "vType", {"id": vehicle_type, "sigma": "0.0", "speedFactor": "1.0", "emissionClass": EMISSION_CLASS[vehicle_type], **type_specs[vehicle_type]})
    total_vehicles_per_hour = max(180, int(900 * max(0.5, min(2.5, demand_multiplier))))
    even_rate = total_vehicles_per_hour / max(len(routes), 1)
    for index, edges in enumerate(routes):
        # With marked roads there are twice as many routes, so twice the traffic keeps each road as busy as before.
        route_rate = 2 * total_vehicles_per_hour * shares[index] if shares else even_rate
        route_id = f"grid_route_{index}"
        ET.SubElement(root, "route", {"id": route_id, "edges": " ".join(edges)})
        for vehicle_type, share in active_mix.items():
            rate = route_rate * share
            if rate < 0.01:
                continue
            ET.SubElement(root, "flow", {
                "id": f"grid_flow_{index}_{vehicle_type}", "type": vehicle_type, "route": route_id,
                "begin": "0", "end": str(DURATION_SECONDS), "period": f"exp({rate / 3600:.8f})",
                "departLane": "best", "departSpeed": "max",
            })
    ET.ElementTree(root).write(route_path, encoding="utf-8", xml_declaration=True)
    return active_mix


def _write_edge_data(additional_path: Path, data_path: Path) -> None:
    root = ET.Element("additional")
    ET.SubElement(root, "edgeData", {
        "id": "urban_edge_data", "file": str(data_path), "begin": "0",
        "end": str(DURATION_SECONDS), "freq": str(STEP_SECONDS), "excludeEmpty": "false",
    })
    ET.ElementTree(root).write(additional_path, encoding="utf-8", xml_declaration=True)


def _run_one(binary: str, network_source: Path, route_path: Path, work_dir: Path, tag: str, seed: int) -> dict[str, Any]:
    network_path = work_dir / f"{tag}.net.xml"
    if network_source != network_path:
        shutil.copy2(network_source, network_path)
    additional_path = work_dir / f"{tag}.add.xml"
    edge_data_path = work_dir / f"{tag}.edge-data.xml"
    summary_path = work_dir / f"{tag}.summary.xml"
    tripinfo_path = work_dir / f"{tag}.tripinfo.xml"
    _write_edge_data(additional_path, edge_data_path)
    command = [
        binary, "-n", str(network_path), "-r", str(route_path), "-a", str(additional_path),
        "--begin", "0", "--end", str(DURATION_SECONDS + DRAIN_SECONDS), "--step-length", "1", "--device.emissions.probability", "1",
        "--summary-output", str(summary_path), "--summary-output.period", str(STEP_SECONDS),
        "--tripinfo-output", str(tripinfo_path), "--tripinfo-output.write-unfinished", "true",
        "--seed", str(seed), "--time-to-teleport", "-1",
        "--no-step-log", "true", "--duration-log.disable", "true", "--ignore-route-errors", "false",
    ]
    started = time.monotonic()
    completed = subprocess.run(command, capture_output=True, text=True, timeout=240, check=False)
    if completed.returncode != 0 or not summary_path.exists():
        detail = (completed.stderr or completed.stdout or "SUMO exited without producing summary data").strip()
        raise RuntimeError(f"SUMO execution failed: {detail[-900:]}")
    summary_root = ET.parse(summary_path).getroot()
    steps = []
    for item in summary_root.findall("step"):
        try: second = int(float(item.get("time", "0")))
        except ValueError: continue
        steps.append({
            "second": second,
            "halting": int(float(item.get("halting", "0"))),
            "running": int(float(item.get("running", "0"))),
            "loaded": int(float(item.get("loaded", "0"))),
            "inserted": int(float(item.get("inserted", "0"))),
            "ended": int(float(item.get("ended", "0"))),
            "mean_speed_mps": float(item.get("meanSpeed", "0")),
            "waiting": float(item.get("waiting", "0")),
        })
    if not steps:
        raise RuntimeError("SUMO completed but no summary time steps were written")

    edge_by_second: dict[int, list[dict[str, float]]] = {}
    if edge_data_path.exists():
        edge_root = ET.parse(edge_data_path).getroot()
        for interval in edge_root.findall("interval"):
            try: second = int(float(interval.get("end", interval.get("begin", "0"))))
            except ValueError: continue
            values = []
            for edge in interval.findall("edge"):
                try:
                    density = float(edge.get("density", "0"))
                    occupancy = float(edge.get("occupancy", "0"))
                    speed = float(edge.get("speed", "0"))
                    values.append({"density": density, "occupancy": occupancy, "speed": speed})
                except ValueError: pass
            edge_by_second[second] = values

    timeline = []
    for target_second in range(0, DURATION_SECONDS + 1, STEP_SECONDS):
        snap = min(steps, key=lambda item: abs(item["second"] - target_second))
        edge_values = edge_by_second.get(target_second, [])
        if not edge_values and edge_by_second:
            nearest = min(edge_by_second, key=lambda second: abs(second - target_second))
            edge_values = edge_by_second[nearest]
        heavy = sum(1 for item in edge_values if item["density"] >= 20 or item["occupancy"] >= 35)
        moderate = sum(1 for item in edge_values if 7 <= item["density"] < 20 or 15 <= item["occupancy"] < 35)
        timeline.append({
            "minute": round(target_second / 60), "queue_total": snap["halting"],
            "vehicles": snap["running"], "heavy_roads": heavy,
            "moderate_roads": moderate, "free_roads": max(0, len(edge_values) - heavy - moderate),
            "mean_speed_kmph": round(snap["mean_speed_mps"] * 3.6, 2),
            "waiting_vehicle_seconds": round(snap["waiting"], 2),
            "vehicles_inserted": snap["inserted"], "vehicles_completed": snap["ended"],
        })

    trips, emissions = [], dict.fromkeys(POLLUTANTS, 0.0)
    for trip in ET.parse(tripinfo_path).getroot().findall("tripinfo"):
        # Time spent queueing to get onto the first road is waiting too.
        held = float(trip.get("departDelay", "0"))
        trips.append({
            "duration": float(trip.get("duration", "0")) + held, "waiting": float(trip.get("waitingTime", "0")) + held,
            "time_loss": float(trip.get("timeLoss", "0")) + held, "route_length_km": max(0.0, float(trip.get("routeLength", "0"))) / 1000.0,
        })
        exhaust = trip.find("emissions")
        for key, name in POLLUTANTS.items():
            emissions[key] += float(exhaust.get(name, "0")) / 1000 if exhaust is not None else 0.0      # SUMO reports milligrams
    return {
        "timeline": timeline,
        "summary": {
            "queue_start": timeline[0]["queue_total"], "queue_end": timeline[-1]["queue_total"],
            "queue_change_percent": round((timeline[-1]["queue_total"] - timeline[0]["queue_total"]) / max(timeline[0]["queue_total"], 1) * 100, 1),
            "road_count": len(edge_by_second.get(DURATION_SECONDS, [])) or 80,
            "heavy_roads_start": timeline[0]["heavy_roads"], "heavy_roads_end": timeline[-1]["heavy_roads"],
            "vehicles_inserted": timeline[-1]["vehicles_inserted"], "vehicles_completed": timeline[-1]["vehicles_completed"],
            "mean_speed_kmph_final": timeline[-1]["mean_speed_kmph"],
            "avg_trip_duration_seconds": round(sum(t["duration"] for t in trips) / len(trips), 2) if trips else None,
            "avg_trip_waiting_seconds": round(sum(t["waiting"] for t in trips) / len(trips), 2) if trips else None,
            "avg_trip_time_loss_seconds": round(sum(t["time_loss"] for t in trips) / len(trips), 2) if trips else None,
            "mean_trip_distance_km": round(sum(t["route_length_km"] for t in trips) / len(trips), 3) if trips else None,
            "total_vehicle_km": round(sum(t["route_length_km"] for t in trips), 3) if trips else None,
            "trip_emissions": {"totals": {key: round(value, 3) for key, value in emissions.items()}} if trips else None,
            "trip_records_including_unfinished": len(trips),
            "runtime_seconds": round(time.monotonic() - started, 2),
        },
    }


def _percent_delta(base: float | None, proposed: float | None) -> float | None:
    if base is None or proposed is None or abs(base) < 1e-9:
        return None
    return round((proposed - base) / abs(base) * 100.0, 2)


def _average(runs: list[dict[str, Any]]) -> dict[str, Any]:
    """One result from several runs: the middle run's hour for the charts, the mean of all runs for every total."""
    middle = sorted(runs, key=lambda run: run["summary"]["avg_trip_waiting_seconds"] or 0)[len(runs) // 2]
    summary = dict(middle["summary"])
    for key in ("queue_end", "vehicles_completed", "vehicles_inserted", "mean_speed_kmph_final", "avg_trip_duration_seconds", "avg_trip_waiting_seconds", "avg_trip_time_loss_seconds", "mean_trip_distance_km", "total_vehicle_km"):
        values = [run["summary"][key] for run in runs if run["summary"].get(key) is not None]
        summary[key] = round(sum(values) / len(values), 2) if values else None
    totals = [run["summary"]["trip_emissions"]["totals"] for run in runs if run["summary"].get("trip_emissions")]
    summary["trip_emissions"] = {"totals": {key: round(sum(item[key] for item in totals) / len(totals), 2) for key in POLLUTANTS}} if totals else None
    return {"timeline": middle["timeline"], "summary": summary}


def _compare(base: dict[str, Any], proposed: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Today's timing against a plan, for each thing the page shows."""
    row = lambda key: {"baseline": base.get(key), "proposed": proposed.get(key), "change_percent": _percent_delta(base.get(key), proposed.get(key))}
    return {
        "average_wait_seconds": row("avg_trip_waiting_seconds"), "average_trip_duration_seconds": row("avg_trip_duration_seconds"), "queue_at_60m": row("queue_end"),
        "vehicles_completed": row("vehicles_completed"), "mean_speed_kmph_final": row("mean_speed_kmph_final"),
    }


def _cycle_of(phases: list[dict[str, Any]]) -> int:
    return sum(int(p.get("green_seconds", 0)) + int(p.get("yellow_seconds", 3)) + int(p.get("all_red_seconds", 1)) for p in phases)


def run_native_sumo_simulation(scenario: str, report: dict[str, Any] | None = None, proposed_phases: list[dict[str, Any]] | None = None, candidates: list[list[dict[str, Any]]] | None = None) -> dict[str, Any] | None:
    """Run today's fixed timing and one or more plans on the same vehicles, and report the plan with the shortest wait."""
    binary = sumo_binary()
    if not binary or not NETWORK.exists():
        return None
    scenario = scenario if scenario in {"baseline", "demand_surge", "signal_priority"} else "baseline"
    plans = candidates or [proposed_phases or []]
    mean_count = float((report or {}).get("mean_vehicles_per_sampled_frame") or 5)
    demand_multiplier = max(0.5, min(2.0, mean_count / 5.0))
    if scenario == "demand_surge":
        demand_multiplier *= 1.25
    network_tree = ET.parse(NETWORK)
    road_shares = _road_shares(report)
    if road_shares:
        straight = _straight_routes(network_tree.getroot())
        routes = [*straight["north_south"], *straight["east_west"]]
        route_shares = [road_shares[name] / len(straight[name]) for name in ("north_south", "east_west") for _ in straight[name]]
    else:
        routes, route_shares = _routes_from_network(network_tree.getroot(), wanted=8), None

    with tempfile.TemporaryDirectory(prefix="urbansaarthi-sumo-") as temp:
        root = Path(temp)
        route_path = root / "traffic.rou.xml"
        vehicle_mix = _write_routes(route_path, routes, demand_multiplier, report=report, shares=route_shares)
        networks = [NETWORK]
        for index, phases in enumerate(plans):
            networks.append(root / f"plan-{index}.net.xml")
            _patch_signal_cycles(NETWORK, networks[-1], phases)
        jobs = [(arm, seed) for arm in range(len(networks)) for seed in range(1, RUNS + 1)]
        with ThreadPoolExecutor(max_workers=max(1, min(4, os.cpu_count() or 1))) as pool:
            finished = list(pool.map(lambda job: _run_one(binary, networks[job[0]], route_path, root, f"run-{job[0]}-{job[1]}", job[1]), jobs))
    results = [_average(finished[arm * RUNS:(arm + 1) * RUNS]) for arm in range(len(networks))]
    baseline, tested = results[0], results[1:]
    chosen = min(range(len(tested)), key=lambda index: tested[index]["summary"]["avg_trip_waiting_seconds"])
    intervention = tested[chosen]
    base_summary, proposed_summary = baseline["summary"], intervention["summary"]
    grams = lambda summary, key: ((summary.get("trip_emissions") or {}).get("totals") or {}).get(key)
    emissions_base, emissions_proposed = base_summary.get("trip_emissions"), proposed_summary.get("trip_emissions")
    summary = {
        **proposed_summary,
        "baseline_queue_end": base_summary["queue_end"],
        "proposed_queue_end": proposed_summary["queue_end"],
        "queue_change_vs_baseline_percent": _percent_delta(base_summary["queue_end"], proposed_summary["queue_end"]),
        "baseline_mean_speed_kmph_final": base_summary.get("mean_speed_kmph_final"),
        "proposed_mean_speed_kmph_final": proposed_summary.get("mean_speed_kmph_final"),
        "demand_multiplier": round(demand_multiplier, 2),
    }
    return {
        "mode": "native_sumo_simulation", "engine": "SUMO CLI / 3,600-second baseline + intervention",
        "scenario": scenario, "duration_minutes": 60, "step_minutes": 5,
        "generated_at": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),
        "summary": summary, "timeline": intervention["timeline"], "baseline_timeline": baseline["timeline"],
        "traffic_comparison": _compare(base_summary, proposed_summary),
        "emissions_comparison": {
            "available": bool(emissions_base and emissions_proposed),
            "method": "Measured in the simulator from each vehicle's engine, including the time it stands at a red light. Signal Plans uses the same method.",
            "baseline": emissions_base, "proposed": emissions_proposed,
            "change_percent": {key: _percent_delta(grams(base_summary, key), grams(proposed_summary, key)) for key in POLLUTANTS},
        },
        "chosen_plan": chosen,
        "cycle_comparison": [{
            "cycle_seconds": _cycle_of(phases), "green_seconds": [int(p.get("green_seconds", 0)) for p in phases],
            "average_wait_seconds": plan["summary"]["avg_trip_waiting_seconds"],
            "wait_change_percent": _percent_delta(base_summary["avg_trip_waiting_seconds"], plan["summary"]["avg_trip_waiting_seconds"]),
            "co2_change_percent": _percent_delta(grams(base_summary, "co2_g"), grams(plan["summary"], "co2_g")), "chosen": index == chosen,
        } for index, (phases, plan) in enumerate(zip(plans, tested))],
        "runs_per_plan": RUNS,
        "training_data": {"road_edges": 80, "network_file": "grid.net.xml", "demand_source": "the same randomly arriving vehicles for every plan; proportions from the vehicle count", "routes": len(routes), "vehicle_mix": vehicle_mix, "road_shares": road_shares},
        "models": {"engine": "native SUMO execution", "simulated_seconds": DURATION_SECONDS, "seeds": list(range(1, RUNS + 1))},
        "notes": [
            "This is a real 3,600-second SUMO execution on the bundled synthetic grid network with generated vehicle routes.",
            f"Today's timing and every plan meet the same vehicles. Each result is the average of {RUNS} runs. The bundled network is synthetic and is not a mapped real junction.",
            "Video detections inform vehicle-class proportions and demand scaling; footage is not geospatially map-matched to the network.",
            "Emissions come from SUMO's engine model (HBEFA 4, European vehicle classes), so they include idling but are not Indian fleet measurements.",
            "Ambient AQI is not inferred from tailpipe emissions. The report's AQI observations, if any, remain separate.",
            "This is a simulated experiment, not a field deployment or authorization to control physical signals.",
        ],
    }
