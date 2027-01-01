"""Citizen assistant: routes, traffic, air quality and road-problem reports, in plain words, in English or Hindi."""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.models import CityAlert
from app.services.agent_engine import (
    _extract_origin_destination, _resolve_city, analyze_routes, find_place, get_air_outlook, get_aqi_snapshot, get_traffic_snapshot,
)
from app.services.agents.base import AgentExecutionResult, call_llm_synthesis, get_llm_provider
from app.services.agents.citizen_words import (
    TEXT, advice, asked_time, hour_label, is_devanagari, outdoor_question, outdoor_verdict, place_word, plain_english, when_label, without_times, word,
)

INDIA = timezone(timedelta(hours=5, minutes=30))
PROBLEMS = (
    ("accident", r"accident|crash|collision", "Accident"), ("waterlogging", r"water\s*-?logg\w*|flooded|flooding", "Waterlogging"),
    ("road_damage", r"pothole|road damage|broken road", "Road damage"), ("signal_failure", r"(broken|faulty|dead|failed)\s+(traffic\s+)?(signal|light)|(signal|light)s?\s+(is|are|not)\s*(not\s+)?(working|broken|off)", "Broken signal"),
    ("traffic_congestion", r"jam\b|blocked road|congestion", "Traffic jam"),
)
# After "in", "near" or "for": words that are about time or people, not places.
_NOT_PLACES = r"(?!(?:me|here|my|him|her|them|us|you|it|his|their|our|an?|old|the (?:city|area|morning|afternoon|evening|night|day)|kids?|child(?:ren)?|baby|people|someone|\d)\b)"


def _place_in(query: str, near: tuple[float, float], strict: bool = False):
    """Find the place in "air in Lucknow" or "traffic near Gomti Nagar". Strict ignores "of" and "for", which a sentence about people uses a lot."""
    joiners = "in|at|near|around" if strict else "in|at|near|around|of|for"
    text = without_times(query)
    match = re.search(rf"\b(?:{joiners})\s+(?:the\s+)?{_NOT_PLACES}([\w .,'-]{{2,60}}?)(?:\s+(?:like|for|is|are|good|bad|safe|ok|okay|and|with|if|to)\b.*)?[?.!]*$", text, re.IGNORECASE)
    if not match:
        return None, None
    name = match.group(1).strip(" .,")
    return find_place(name, near), name


def run_citizen_agent(query: str, db: Session | None = None, latitude: float | None = None, longitude: float | None = None, dest_latitude: float | None = None, dest_longitude: float | None = None, preference: str = "balanced", language: str | None = None) -> dict[str, Any]:
    original = query.strip()
    q = plain_english(original)
    lang = "hi" if is_devanagari(original) or language == "hi" else "en"
    say = TEXT[lang]
    has_location = latitude is not None and longitude is not None
    here = (latitude, longitude) if has_location else (28.6139, 77.2090)
    minutes = lambda value: say["mins"].format(m=value) if value < 60 else say["hours"].format(h=value // 60, m=value % 60)
    here_name = lambda lat, lon: place_word(lang, _resolve_city(lat, lon)["name"])

    def answer(text: str, results: list[dict], mode: str = "live", label: str = "", **extra: Any) -> dict[str, Any]:
        return AgentExecutionResult(
            agent_role="citizen", query=query, response_text=text, data_mode=mode, data_mode_label=label,
            tools_called=[result["tool"] for result in results],
            steps=[{"step": i + 1, "tool": result["tool"], "status": "success" if result.get("available", True) else "unavailable", "data_mode": result.get("data_mode"), "data_mode_label": result.get("data_mode_label"), "result": result} for i, result in enumerate(results)],
            llm_mode=extra.pop("llm_mode", "rule_based_fallback"), llm_model=extra.pop("llm_model", None), recommendations=extra.pop("recommendations", []), extra_data=extra,
        ).to_dict()

    labels = lambda results: " · ".join(word(lang, result["data_mode_label"]) for result in results if result["available"])

    # 1. Status of an earlier report
    found = re.search(r"\b(INC-20\d\d-[A-Z0-9]{4,12})\b", original, re.IGNORECASE)
    if found and db is not None:
        reference = found.group(1).upper()
        alert = db.query(CityAlert).filter(CityAlert.public_id == reference).first()
        result = {"tool": "get_incident_status", "available": True, "reference_id": reference, "found": alert is not None, "status": alert.status if alert else "not_found"}
        if not alert:
            return answer(say["no_report"].format(ref=reference), [result])
        text = say["report_status"].format(ref=reference, status=alert.status, meaning=word(lang, alert.status), title=alert.title)
        if alert.resolution_note:
            text += say["team_note"].format(note=alert.resolution_note)
        return answer(text, [result])

    # 2. A new report. Only when someone clearly asks to report, never because a question mentions an accident.
    wants_report = re.search(r"\b(report(ing)?|complain|complaint|log|raise)\b", q, re.IGNORECASE) and not original.endswith("?")
    problem = next(((kind, label) for kind, pattern, label in PROBLEMS if re.search(pattern, q, re.IGNORECASE)), None)
    if wants_report and problem and db is not None:
        place, asked = _place_in(q, here)
        said = word(lang, problem[1])
        if not place and (asked or not has_location):
            return answer(say["report_where"].format(problem=said if lang == "hi" else said.lower()), [{"tool": "submit_incident_report", "available": True, "status": "needs_location"}])
        lat, lon, where = place or (*here, f"your location, {_resolve_city(*here)['name']}")
        reference = f"INC-{datetime.now(timezone.utc).year}-{uuid.uuid4().hex[:6].upper()}"
        db.add(CityAlert(public_id=reference, title=f"{problem[1]} near {where}"[:200], description=original, category="incident", severity="high" if problem[0] == "accident" else "medium", status="submitted", latitude=lat, longitude=lon, starts_at=datetime.now(timezone.utc)))
        db.commit()
        result = {"tool": "submit_incident_report", "available": True, "reference_id": reference, "incident_type": problem[0], "location": where, "coordinates": [lat, lon], "status": "submitted"}
        text = say["report_saved"].format(problem=said, place=where if place else say["your_location"] if lang == "hi" else where, ref=reference)
        return answer((say["emergency"] if problem[0] == "accident" else "") + text, [result])

    now = datetime.now(INDIA).replace(tzinfo=None)
    when = asked_time(q, now)
    wants_air = bool(re.search(r"\b(aqi|air|pollut\w*|pm\s*2\.?5|pm\s*10|smog|breath\w*|mask)\b", q, re.IGNORECASE))
    wants_traffic = bool(re.search(r"\b(traffic|congest\w*|jam(s|med)?|busy|heavy|slow|delays?|rush hour)\b", q, re.IGNORECASE))
    outing = None if re.search(r"\bfrom\s+\S.*\bto\s+\S", q, re.IGNORECASE) else outdoor_question(q)

    # 3. "Is it safe for my father to go out tomorrow morning?", or the air at a later time
    if outing or (wants_air and when and not wants_traffic):
        place, asked = _place_in(q, here, strict=bool(outing))
        if asked and not place and not outing:
            return answer(say["not_found_place"].format(name=asked), [])
        if not place and not has_location:
            return answer(say["ask_place"], [])
        lat, lon, name = place or (*here, _resolve_city(*here)["name"])
        outlook = get_air_outlook(lat, lon, when)
        if not outlook["available"]:
            return answer(say["no_air"].format(place=place_word(lang, name)), [outlook], mode="unavailable")
        who = (outing or {}).get("who")
        text = say["outlook"].format(place=place_word(lang, name), when=when_label(lang, when), aqi=outlook["aqi"], band=word(lang, outlook["category"]), verdict=outdoor_verdict(lang, outlook["advice_band"], who))
        text += say["worse_then"] if outlook["worse_than_day"] else ""
        text += say["cleanest"].format(hour=hour_label(lang, outlook["cleanest_hour"])) if when and outlook["cleanest_hour"] is not None else ""
        text += say["health_note"] if who else say["general_note"] if outing else ""
        return answer(text, [outlook], label=labels([outlook]), city=_resolve_city(lat, lon)["name"])

    lat, lon, to_lat, to_lon, from_name, to_name, unknown = _extract_origin_destination(q, *here, dest_latitude, dest_longitude)
    wants_route = to_lat is not None or bool(unknown) or bool(re.search(r"\b(routes?|directions?|navigate|how (do|to|can) .*(reach|get|go))\b", q, re.IGNORECASE))

    # 4. Route
    if re.search(r"\b(metro|bus(es)?)\b", q, re.IGNORECASE):
        return answer(say["metro"], [{"tool": "open_transit_page", "available": True, "page": "/citizen/transit"}])
    if wants_route:
        if unknown:
            return answer(say["not_found_route"].format(names=say["or"].join(unknown), first=unknown[0]), [{"tool": "get_route_options", "available": True, "status": "place_not_found"}], needs_destination=True)
        if to_lat is None:
            return answer(say["ask_both"], [{"tool": "get_route_options", "available": True, "status": "needs_destination"}], needs_destination=True)
        if not from_name and not has_location:
            return answer(say["ask_start"].format(end=to_name), [{"tool": "get_route_options", "available": True, "status": "needs_origin"}], needs_destination=False)
        travel = "walking" if re.search(r"\b(walk|walking|on foot)\b", q, re.IGNORECASE) else "cycling" if re.search(r"\b(cycle|cycling|bicycle)\b", q, re.IGNORECASE) else "driving"
        routes, air = analyze_routes(lat, lon, to_lat, to_lon, mode=travel), get_aqi_snapshot(to_lat, to_lon)
        start, end = from_name or say["your_location"], to_name or say["your_destination"]
        if not routes["available"]:
            return answer(say["no_route"].format(start=start, end=end, km=routes["straight_line_km"]), [routes], mode="unavailable", label=routes["data_mode_label"])
        best = routes["routes"][0]
        lines = [f"**{start} → {end}**", say["fastest"].format(how=say[travel], km=best["distance_km"], time=minutes(best["estimated_duration_min"])) + (say["co2"].format(kg=f"{best['co2_estimate_g'] / 1000:.1f}") if travel == "driving" and best.get("co2_estimate_g") else "." if lang == "en" else "।")]
        lines += [say["other_route"].format(n=i, km=r["distance_km"], time=minutes(r["estimated_duration_min"])) for i, r in enumerate(routes["routes"][1:], 1)]
        if air["available"]:
            lines.append(say["air_there"].format(aqi=air["current"]["aqi"], band=word(lang, air["current"]["category"])))
        lines.append(say["route_note"])
        return answer("\n".join(lines), [routes, air], label=labels((routes, air)), routes=routes["routes"], needs_destination=False, city=_resolve_city(lat, lon)["name"])

    if not (wants_air or wants_traffic):
        return answer(say["help"], [], label="")

    # 5. Traffic and air for one place, now
    place, asked = _place_in(q, here)
    if asked and not place:
        return answer(say["not_found_place"].format(name=asked), [])
    if not place and not has_location:
        return answer(say["ask_place"], [])
    lat, lon, name = place or (*here, _resolve_city(*here)["name"])
    name = place_word(lang, name)
    results, parts = [], []
    if wants_traffic:
        traffic = get_traffic_snapshot(lat, lon)
        results.append(traffic)
        if traffic["available"]:
            slow = [road for road in traffic["roads"] if road["status"] in ("Heavy", "Slow", "Closed")][:4]
            level, lower = word(lang, traffic["summary"]["congestion_level"]), (lambda text: text if lang == "hi" else text.lower())
            parts.append(say["traffic"].format(place=name, level=lower(level)) + ("\n".join(say["road_closed" if r["status"] == "Closed" else "road"].format(road=r["road"], status=lower(word(lang, r["status"])), speed=r["speed_kmph"], usual=r["usual_kmph"]) for r in slow) if slow else say["roads_ok"].format(n=traffic["summary"]["roads_checked"])))
        else:
            parts.append(say["no_traffic"].format(place=name, note=traffic["note"]))
    if wants_air:
        air = get_aqi_snapshot(lat, lon)
        results.append(air)
        if air["available"]:
            later = air.get("in_6_hours")
            parts.append(say["air"].format(place=name, aqi=air["current"]["aqi"], band=word(lang, air["current"]["category"]), advice=advice(lang, air["current"]["category"], air["health_advice"])) + (say["later"].format(aqi=later["aqi"], band=word(lang, later["category"])) if later else ""))
        else:
            parts.append(say["no_air"].format(place=name))

    provider, _, model = get_llm_provider()
    written = None
    if any(result["available"] for result in results):
        written = call_llm_synthesis(
            f"You are UrbanSaarthi, a travel helper for Indian cities. Answer in at most 4 short sentences of simple {'Hindi, in Devanagari script' if lang == 'hi' else 'English'}. "
            "Use only the numbers in the tool results; never add roads, numbers or causes that are not there. AQI is the Indian CPCB scale.", original, results)
    return answer(written or "\n\n".join(parts), results, mode="live" if any(r["available"] for r in results) else "unavailable", label=labels(results), city=_resolve_city(lat, lon)["name"],
                  llm_mode="llm" if written else "rule_based_fallback", llm_model=model if written and provider != "fallback" else None)
