"""Citizen assistant: routes, traffic, air quality and road-problem reports, in plain words."""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.models import CityAlert
from app.services.agent_engine import (
    _extract_origin_destination, _resolve_city, analyze_routes, find_place, get_aqi_snapshot, get_traffic_snapshot,
)
from app.services.agents.base import AgentExecutionResult, call_llm_synthesis, get_llm_provider

HELP = (
    "I can help with four things:\n\n"
    "• **Routes** – “from Charbagh to Hazratganj”\n"
    "• **Traffic** – “traffic near Gomti Nagar”\n"
    "• **Air quality** – “how is the air in Lucknow?”\n"
    "• **Road problems** – “report a pothole near Alambagh”"
)
PROBLEMS = (
    ("accident", r"accident|crash|collision", "Accident"), ("waterlogging", r"water\s*-?logg\w*|flooded|flooding", "Waterlogging"),
    ("road_damage", r"pothole|road damage|broken road", "Road damage"), ("signal_failure", r"(broken|faulty|dead|failed)\s+(traffic\s+)?(signal|light)|(signal|light)s?\s+(is|are|not)\s*(not\s+)?(working|broken|off)", "Broken signal"),
    ("traffic_congestion", r"jam\b|blocked road|congestion", "Traffic jam"),
)
STATUS_WORDS = {"submitted": "received, waiting for review", "reviewing": "being looked at", "verified": "confirmed by the city team", "resolved": "fixed", "dismissed": "closed without action"}


def _answer(query: str, text: str, results: list[dict], mode: str = "live", label: str = "", **extra: Any) -> dict[str, Any]:
    return AgentExecutionResult(
        agent_role="citizen", query=query, response_text=text, data_mode=mode, data_mode_label=label,
        tools_called=[result["tool"] for result in results],
        steps=[{"step": i + 1, "tool": result["tool"], "status": "success" if result.get("available", True) else "unavailable", "data_mode": result.get("data_mode"), "data_mode_label": result.get("data_mode_label"), "result": result} for i, result in enumerate(results)],
        llm_mode=extra.pop("llm_mode", "rule_based_fallback"), llm_model=extra.pop("llm_model", None), recommendations=extra.pop("recommendations", []), extra_data=extra,
    ).to_dict()


def _place_in(query: str, near: tuple[float, float]):
    """Find the place in "air in Lucknow" or "traffic near Gomti Nagar"."""
    match = re.search(r"\b(?:in|at|near|around|of|for)\s+(?!me\b|here\b|my\b|the (?:city|area)\b)([\w .,'-]{2,60}?)(?:\s+(?:right now|now|today|tonight|like)\b.*)?[?.!]*$", query, re.IGNORECASE)
    if not match:
        return None, None
    return find_place(match.group(1), near), match.group(1).strip()


def _minutes(value: int) -> str:
    return f"{value} min" if value < 60 else f"{value // 60} h {value % 60} min"


def run_citizen_agent(query: str, db: Session | None = None, latitude: float | None = None, longitude: float | None = None, dest_latitude: float | None = None, dest_longitude: float | None = None, preference: str = "balanced") -> dict[str, Any]:
    q = query.strip()
    has_location = latitude is not None and longitude is not None
    here = (latitude, longitude) if has_location else (28.6139, 77.2090)

    # 1. Status of an earlier report
    found = re.search(r"\b(INC-20\d\d-[A-Z0-9]{4,12})\b", q, re.IGNORECASE)
    if found and db is not None:
        reference = found.group(1).upper()
        alert = db.query(CityAlert).filter(CityAlert.public_id == reference).first()
        result = {"tool": "get_incident_status", "available": True, "reference_id": reference, "found": alert is not None, "status": alert.status if alert else "not_found"}
        if not alert:
            return _answer(query, f"I can't find a report with the number **{reference}**. Please check it and try again.", [result])
        text = f"Report **{reference}** is **{alert.status}**: {STATUS_WORDS.get(alert.status, alert.status)}.\n\n{alert.title}"
        if alert.resolution_note:
            text += f"\nNote from the city team: {alert.resolution_note}"
        return _answer(query, text, [result])

    # 2. A new report. Only when someone clearly asks to report, never because a question mentions an accident.
    wants_report = re.search(r"\b(report(ing)?|complain|complaint|log|raise)\b", q, re.IGNORECASE) and not q.endswith("?")
    problem = next(((kind, label) for kind, pattern, label in PROBLEMS if re.search(pattern, q, re.IGNORECASE)), None)
    if wants_report and problem and db is not None:
        place, _ = _place_in(q, here)
        if not place and not has_location:
            return _answer(query, f"I can file that. Where is the {problem[1].lower()}? For example: “report {problem[1].lower()} near Alambagh, Lucknow”.", [{"tool": "submit_incident_report", "available": True, "status": "needs_location"}])
        lat, lon, where = place or (*here, f"your location, {_resolve_city(*here)['name']}")
        reference = f"INC-{datetime.now(timezone.utc).year}-{uuid.uuid4().hex[:6].upper()}"
        db.add(CityAlert(public_id=reference, title=f"{problem[1]} near {where}"[:200], description=q, category="incident", severity="high" if problem[0] == "accident" else "medium", status="submitted", latitude=lat, longitude=lon, starts_at=datetime.now(timezone.utc)))
        db.commit()
        result = {"tool": "submit_incident_report", "available": True, "reference_id": reference, "incident_type": problem[0], "location": where, "coordinates": [lat, lon], "status": "submitted"}
        text = f"Your report is saved: **{problem[1]} near {where}**.\n\nYour report number is **{reference}**. Ask me “status of {reference}” any time."
        if problem[0] == "accident":
            text = "**If anyone is hurt, call 112 now.** This report does not alert the police or an ambulance.\n\n" + text
        return _answer(query, text, [result])

    wants_air = bool(re.search(r"\b(aqi|air|pollut\w*|pm\s*2\.?5|pm\s*10|smog|breath\w*|mask)\b", q, re.IGNORECASE))
    wants_traffic = bool(re.search(r"\b(traffic|congest\w*|jam(s|med)?|busy|heavy|slow|delays?|rush hour)\b", q, re.IGNORECASE))
    lat, lon, to_lat, to_lon, from_name, to_name, unknown = _extract_origin_destination(q, *here, dest_latitude, dest_longitude)
    wants_route = to_lat is not None or bool(unknown) or bool(re.search(r"\b(routes?|directions?|navigate|how (do|to|can) .*(reach|get|go))\b", q, re.IGNORECASE))

    # 3. Route
    if re.search(r"\b(metro|bus(es)?)\b", q, re.IGNORECASE):
        tip = {"tool": "open_transit_page", "available": True, "page": "/citizen/transit"}
        return _answer(query, "Open **Bus & Metro** in the menu: pick your first and last metro station and it shows the lines, changes and time. It covers the Delhi and Lucknow metro, and lists bus stops near you.", [tip])
    if wants_route:
        if unknown:
            return _answer(query, f"I couldn't find **{' or '.join(unknown)}** on the map. Try adding the city, for example “{unknown[0]}, Lucknow”.", [{"tool": "get_route_options", "available": True, "status": "place_not_found"}], needs_destination=True)
        if to_lat is None:
            return _answer(query, "Where would you like to go? Tell me both places, for example **“from Charbagh to Hazratganj”**.", [{"tool": "get_route_options", "available": True, "status": "needs_destination"}], needs_destination=True)
        if not from_name and not has_location:
            return _answer(query, f"Where are you starting from? For example: **“from Charbagh to {to_name}”**.", [{"tool": "get_route_options", "available": True, "status": "needs_origin"}], needs_destination=False)
        travel = "walking" if re.search(r"\b(walk|walking|on foot)\b", q, re.IGNORECASE) else "cycling" if re.search(r"\b(cycle|cycling|bicycle)\b", q, re.IGNORECASE) else "driving"
        routes, air = analyze_routes(lat, lon, to_lat, to_lon, mode=travel), get_aqi_snapshot(to_lat, to_lon)
        start, end = from_name or "your location", to_name or "your destination"
        if not routes["available"]:
            return _answer(query, f"The route service isn't answering right now, so I can't give you a route from {start} to {end}. It is about {routes['straight_line_km']} km in a straight line. Please try again in a minute.", [routes], mode="unavailable", label=routes["data_mode_label"])
        best = routes["routes"][0]
        how = {"driving": "by road", "walking": "on foot", "cycling": "by bicycle"}[travel]
        lines = [f"**{start} → {end}**", f"Fastest {how}: **{best['distance_km']} km, about {_minutes(best['estimated_duration_min'])}**" + (f", roughly {best['co2_estimate_g'] / 1000:.1f} kg CO₂ by petrol car." if travel == "driving" and best.get("co2_estimate_g") else ".")]
        lines += [f"• {r['name']}: {r['distance_km']} km, about {_minutes(r['estimated_duration_min'])}" for r in routes["routes"][1:]]
        if air["available"]:
            lines.append(f"Air at your destination: AQI **{air['current']['aqi']}** ({air['current']['category']}).")
        lines.append("These times don't include live traffic. Open the Route planner to see the map.")
        return _answer(query, "\n".join(lines), [routes, air], label=" · ".join(x["data_mode_label"] for x in (routes, air) if x["available"]), routes=routes["routes"], needs_destination=False, city=_resolve_city(lat, lon)["name"])

    if not (wants_air or wants_traffic):
        return _answer(query, HELP, [], label="")

    # 4. Traffic and air for one place
    place, asked = _place_in(q, here)
    if asked and not place:
        return _answer(query, f"I couldn't find **{asked}** on the map. Try a nearby landmark or add the city.", [])
    if not place and not has_location:
        return _answer(query, "Which place? For example **“air quality in Lucknow”** or **“traffic near India Gate”**. You can also turn on location.", [])
    lat, lon, name = place or (*here, _resolve_city(*here)["name"])
    results, parts = [], []
    if wants_traffic:
        traffic = get_traffic_snapshot(lat, lon)
        results.append(traffic)
        if traffic["available"]:
            slow = [road for road in traffic["roads"] if road["status"] in ("Heavy", "Slow", "Closed")][:4]
            parts.append(f"**Traffic near {name}: {traffic['summary']['congestion_level'].lower()}**\n" + ("\n".join(f"• {r['road']}: {r['status'].lower()}, {r['speed_kmph']} km/h (usually {r['usual_kmph']})" for r in slow) if slow else f"All {traffic['summary']['roads_checked']} roads I checked are moving normally."))
        else:
            parts.append(f"I can't see live traffic near {name} right now. {traffic['note']}")
    if wants_air:
        air = get_aqi_snapshot(lat, lon)
        results.append(air)
        if air["available"]:
            later = air.get("in_6_hours")
            parts.append(f"**Air near {name}: AQI {air['current']['aqi']} ({air['current']['category']})**\n{air['health_advice']}" + (f"\nExpected in 6 hours: {later['aqi']} ({later['category']})." if later else ""))
        else:
            parts.append(f"I can't get air quality for {name} right now. Please try again in a minute.")

    provider, _, model = get_llm_provider()
    written = None
    if any(result["available"] for result in results):
        written = call_llm_synthesis(
            "You are UrbanSaarthi, a travel helper for Indian cities. Answer in at most 4 short sentences of simple English, or in Hindi if the question is in Hindi. "
            "Use only the numbers in the tool results; never add roads, numbers or causes that are not there. AQI is the Indian CPCB scale.", q, results)
    return _answer(query, written or "\n\n".join(parts), results, mode="live" if any(r["available"] for r in results) else "unavailable",
                   label=" · ".join(r["data_mode_label"] for r in results if r["available"]), city=_resolve_city(lat, lon)["name"],
                   llm_mode="llm" if written else "rule_based_fallback", llm_model=model if written and provider != "fallback" else None)
