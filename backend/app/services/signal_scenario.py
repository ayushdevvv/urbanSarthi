"""Apply operator-authored signal timings to the trained SUMO queue forecast.

This is an analytical what-if overlay over the trained forecast, not a live
controller command or a running TraCI simulation.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
import xml.etree.ElementTree as ET


def _movement_axis(value: str | None) -> str | None:
    text = str(value or "").lower().replace("-", "_").replace(" ", "_")
    compact = text.replace("_", "")
    if any(token in compact for token in ("north", "south", "ns")):
        return "NS"
    if any(token in compact for token in ("east", "west", "ew")):
        return "EW"
    return None


@lru_cache(maxsize=1)
def _sumo_edge_axes() -> dict[str, str]:
    net_path = Path(__file__).resolve().parents[1] / "ml" / "traffic_simulation" / "data" / "grid.net.xml"
    root = ET.parse(net_path).getroot()
    axes: dict[str, str] = {}
    for edge in root.findall("edge"):
        edge_id = edge.get("id")
        if not edge_id or edge.get("function") == "internal":
            continue
        lane = edge.find("lane")
        if lane is None:
            continue
        points = lane.get("shape", "").split()
        if len(points) < 2:
            continue
        try:
            x1, y1 = (float(value) for value in points[0].split(",")[:2])
            x2, y2 = (float(value) for value in points[-1].split(",")[:2])
        except (TypeError, ValueError):
            continue
        axes[edge_id] = "EW" if abs(x2 - x1) >= abs(y2 - y1) else "NS"
    return axes


def _plan_green_shares(signal_plan: dict) -> tuple[dict[str, float], int, list[dict]]:
    phases = list(signal_plan.get("phases") or [])
    normalized = []
    for index, phase in enumerate(phases):
        movement = phase.get("movement") or phase.get("name")
        axis = _movement_axis(movement)
        if axis is None and len(phases) >= 2:
            axis = "NS" if index % 2 == 0 else "EW"
        green = max(0, int(phase.get("green_seconds") or 0))
        yellow = max(0, int(phase.get("yellow_seconds") or 0))
        all_red = max(0, int(phase.get("all_red_seconds") or 0))
        normalized.append({
            "name": str(phase.get("name") or movement or f"Phase {index + 1}"),
            "movement": str(movement or ""), "axis": axis,
            "green_seconds": green, "yellow_seconds": yellow,
            "all_red_seconds": all_red,
        })
    cycle = sum(item["green_seconds"] + item["yellow_seconds"] + item["all_red_seconds"] for item in normalized)
    if cycle <= 0:
        raise ValueError("Signal plan must contain positive green time")
    green_by_axis = {"NS": 0, "EW": 0}
    for phase in normalized:
        if phase["axis"] in green_by_axis:
            green_by_axis[phase["axis"]] += phase["green_seconds"]
    return {axis: value / cycle for axis, value in green_by_axis.items()}, cycle, normalized


def apply_signal_plan_to_scenario(scenario: dict, signal_plan: dict) -> dict:
    """Return a copy of a trained queue timeline with phase-weighted queue changes."""
    timeline = scenario.get("timeline") or []
    if not timeline:
        raise ValueError("A model timeline is required before applying signal timings")
    green_shares, cycle_seconds, phases = _plan_green_shares(signal_plan)
    edge_axes = _sumo_edge_axes()

    first_roads = timeline[0].get("roads") or []
    demand_by_axis = {"NS": 0.0, "EW": 0.0}
    for road in first_roads:
        axis = edge_axes.get(str(road.get("road") or ""))
        if axis:
            demand_by_axis[axis] += max(0.0, float(road.get("queue") or 0))
    demand_total = sum(demand_by_axis.values())
    demand_shares = ({axis: value / demand_total for axis, value in demand_by_axis.items()}
                     if demand_total > 0 else {"NS": 0.5, "EW": 0.5})

    # Lower green capacity relative to directional demand means queues grow
    # faster; the inverse releases queues. Bounds prevent unrealistic swings.
    queue_factors = {}
    for axis in ("NS", "EW"):
        capacity_share = green_shares[axis]
        demand_share = demand_shares[axis]
        pressure = demand_share / max(capacity_share, 0.025)
        queue_factors[axis] = max(0.68, min(1.55, 1.0 + 0.48 * (pressure - 1.0)))

    adjusted_timeline = []
    duration = max(1, int(scenario.get("duration_minutes") or timeline[-1].get("minute") or 60))
    for frame in timeline:
        progress = max(0.0, min(1.0, float(frame.get("minute") or 0) / duration))
        adjusted_roads = []
        for road in frame.get("roads") or []:
            next_road = dict(road)
            axis = edge_axes.get(str(road.get("road") or ""))
            factor = 1.0 + (queue_factors.get(axis, 1.0) - 1.0) * progress if axis else 1.0
            queue = max(0.0, float(road.get("queue") or 0) * factor)
            next_road["queue"] = round(queue, 1)
            next_road["level"] = "Free" if queue < 3 else "Moderate" if queue < 10 else "Heavy"
            if axis:
                next_road["signal_axis"] = axis
            adjusted_roads.append(next_road)
        adjusted_roads.sort(key=lambda item: float(item.get("queue") or 0), reverse=True)
        total = sum(float(road.get("queue") or 0) for road in adjusted_roads)
        adjusted_timeline.append({
            **frame,
            "queue_total": round(total),
            "heavy_roads": sum(road["level"] == "Heavy" for road in adjusted_roads),
            "moderate_roads": sum(road["level"] == "Moderate" for road in adjusted_roads),
            "free_roads": sum(road["level"] == "Free" for road in adjusted_roads),
            "roads": adjusted_roads,
        })

    output = dict(scenario)
    output["timeline"] = adjusted_timeline
    initial, final = adjusted_timeline[0], adjusted_timeline[-1]
    summary = dict(scenario.get("summary") or {})
    summary.update({
        "queue_start": initial["queue_total"], "queue_end": final["queue_total"],
        "queue_change_percent": round((final["queue_total"] - initial["queue_total"]) / max(initial["queue_total"], 1) * 100, 1),
        "heavy_roads_start": initial["heavy_roads"], "heavy_roads_end": final["heavy_roads"],
    })
    output["summary"] = summary
    output["scenario"] = "signal_plan"
    output["signal_plan"] = {
        "id": signal_plan.get("id"), "public_id": signal_plan.get("public_id"),
        "name": signal_plan.get("name") or signal_plan.get("plan_type") or "Applied signal plan",
        "junction_id": signal_plan.get("junction_id"), "cycle_seconds": cycle_seconds,
        "phases": phases,
        "green_share_percent": {axis: round(value * 100, 1) for axis, value in green_shares.items()},
        "directional_demand_share_percent": {axis: round(value * 100, 1) for axis, value in demand_shares.items()},
        "queue_factors_at_horizon": {axis: round(value, 3) for axis, value in queue_factors.items()},
    }
    output["notes"] = list(scenario.get("notes") or []) + [
        "The selected signal phases are applied to the trained SUMO queue forecast as a directional green-capacity what-if. The result is analytical and does not operate a physical signal controller."
    ]
    return output
