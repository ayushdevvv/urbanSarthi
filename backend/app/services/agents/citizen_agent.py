"""Citizen assistant: routes, traffic, air quality and road-problem reports, in plain words, in English or Hindi."""
from __future__ import annotations

import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.models import CityAlert
from app.services.agent_engine import (
    CITY_CENTRES, _extract_origin_destination, _resolve_city, analyze_routes, find_place, get_air_outlook, get_aqi_snapshot, get_traffic_snapshot,
)
from app.services.agents.base import AgentExecutionResult, get_llm_provider
from app.services.agents.everyday import EMERGENCY, PLACE_HINDI, everyday_answer, nearest_wanted, urgent
from app.services.agents.understand import understand
from app.services.agents.citizen_words import (
    MODE_WHY, MODE_WORDS, POLLUTANT, TEXT, WHO_WORDS, advice, asked_time, day_label, hour_label, is_devanagari, is_hinglish, outdoor_question, outdoor_verdict,
    place_word, plain_english, read_trip, same_as_before, travel_choice, when_label, who_in, without_times, word,
)

INDIA = timezone(timedelta(hours=5, minutes=30))
PROBLEMS = (
    ("accident", r"accident|crash|collision", "Accident"), ("waterlogging", r"water\s*-?logg\w*|flooded|flooding|water (is )?(on|over|all over) (the )?(road|street)", "Waterlogging"),
    ("other", r"(street|lamp)\s*-?(lights?|posts?|lamps?)", "Street light not working"), ("road_damage", r"man-?hole|open drain", "Open manhole"),
    ("other", r"garbage|rubbish|trash", "Garbage on the road"), ("other", r"fallen tree|tree (has )?fallen", "Fallen tree"),
    ("road_damage", r"potholes?|road damage|(broken|damaged) road", "Road damage"), ("signal_failure", r"(broken|faulty|dead|failed)\s+(traffic\s+)?(signal|light)|(signal|light)s?\s+(is|are|not)\s*(not\s+)?(working|broken|off)|(signal|light) (broken|dead|faulty)", "Broken signal"),
    ("traffic_congestion", r"jam\b|blocked road|congestion", "Traffic jam"),
)
# After "in", "near" or "for": words that are about time or people, not places.
_NOT_PLACES = r"(?!(?:me|here|my|him|her|them|us|you|it|his|their|our|an?|old|the (?:city|area|morning|afternoon|evening|night|day)|kids?|child(?:ren)?|baby|people|someone|\d)\b)"


def _place_in(query: str, near: tuple[float, float], strict: bool = False):
    """Find the place in "air in Lucknow" or "traffic near Gomti Nagar". Strict ignores "of" and "for", which a sentence about people uses a lot."""
    joiners = "in|at|near|around" if strict else "in|at|near|around|of|for"
    text = without_times(query)
    match = re.search(rf"\b(?:{joiners})\s+(?:the\s+)?{_NOT_PLACES}([\w .,'-]{{2,60}}?)(?:\s+(?:like|for|is|are|good|bad|safe|ok|okay|and|with|if|to|jammed|busy|blocked|crowded|clear|congested|heavy|open|closed|free)\b.*)?[?.!]*$", text, re.IGNORECASE)
    if not match:
        return None, None
    name = match.group(1).strip(" .,")
    return find_place(name, near), name


def run_citizen_agent(query: str, db: Session | None = None, latitude: float | None = None, longitude: float | None = None, dest_latitude: float | None = None, dest_longitude: float | None = None, preference: str = "balanced", language: str | None = None, recent: list[str] | None = None, precise: bool = True) -> dict[str, Any]:
    """`precise` says that latitude and longitude are where the person is. The site sends its chosen city's centre
    when it doesn't know, and that must never be taken for the place of an accident or the start of a trip.

    Our own rules answer first. A language model, when a key is set, only says what a question means that the rules
    could not read; the rules then answer that. It never words or changes an answer that holds live data."""
    asked = dict(db=db, latitude=latitude, longitude=longitude, dest_latitude=dest_latitude, dest_longitude=dest_longitude, language=language, recent=recent, precise=precise)
    found = _by_rules(query, **asked)
    weak = found.pop("weak", None)
    if not weak:
        return found
    understood = understand(query.strip(), recent, "citizen", found["language"]) or {}
    engine = {"mode": "llm", "model": get_llm_provider()[2]}
    if understood.get("rewrite"):
        better = _by_rules(query, meant=understood["rewrite"], **asked)
        if not better.pop("weak", None):
            return {**better, "llm_engine": engine}
    if understood.get("answer") and weak == "unread":
        return {**found, "response": understood["answer"], "llm_engine": engine}
    return found


def _by_rules(query: str, db: Session | None, latitude: float | None, longitude: float | None, dest_latitude: float | None, dest_longitude: float | None, language: str | None, recent: list[str] | None, precise: bool, meant: str | None = None) -> dict[str, Any]:
    """`meant` is the same question in plainer words. The result has "weak" when the rules did not really understand:
    "unread" for the help menu, "place" when a place in it could not be found."""
    original = query.strip()
    q = plain_english(original)
    lang = "hi" if is_devanagari(original) or language == "hi" or is_hinglish(original) else "en"
    say = TEXT[lang]
    has_location = latitude is not None and longitude is not None
    knows_where = has_location and precise
    here = (latitude, longitude) if has_location else (28.6139, 77.2090)
    minutes = lambda value: say["mins"].format(m=value) if value < 60 else say["hours"].format(h=value // 60, m=value % 60)
    here_name = lambda lat, lon: place_word(lang, _resolve_city(lat, lon)["name"])

    def answer(text: str, results: list[dict], mode: str = "live", label: str = "", **extra: Any) -> dict[str, Any]:
        return AgentExecutionResult(
            agent_role="citizen", query=query, response_text=text, data_mode=mode, data_mode_label=label,
            tools_called=[result["tool"] for result in results],
            steps=[{"step": i + 1, "tool": result["tool"], "status": "success" if result.get("available", True) else "unavailable", "data_mode": result.get("data_mode"), "data_mode_label": result.get("data_mode_label"), "result": result} for i, result in enumerate(results)],
            recommendations=extra.pop("recommendations", []), extra_data={"language": lang, **extra},
        ).to_dict()

    def offer(problem: tuple, spot: str | None) -> dict[str, str]:
        """A button that files the report. The label is in the person's language, the query is what the rules read."""
        said, spot = word(lang, problem[1]), spot.title() if spot and spot.islower() else spot
        return {"label": f"Send the report: {said}{f' near {spot}' if spot else ''}" if lang == "en" else f"शिकायत भेजें: {said}{f', {spot} के पास' if spot else ''}", "query": f"Report {problem[1].lower()}" + (f" near {spot}" if spot else "")}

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

    # Someone may be in danger: that comes before everything else.
    wants_report = re.search(r"\b(report(ing)?|complain|complaint|log|raise)\b", q, re.IGNORECASE) and not original.endswith("?")
    problem = next(((kind, label) for kind, pattern, label in PROBLEMS if re.search(pattern, q, re.IGNORECASE)), None)
    asks_about = original.endswith("?") and not urgent(q)
    happening = bool(problem) and not asks_about and not wants_report and not re.search(r"\b(avoid\w*|route|how (do|to|can)|from\s+\S.*\bto)\b", q, re.IGNORECASE)
    if (urgent(q) and not (wants_report and problem)) or (happening and problem[0] == "accident"):
        text, extra = EMERGENCY[lang], {}
        if problem:
            spot = _place_in(q, here)[1]
            extra["suggestions"] = [offer(problem, spot)]
            text += say["emergency_report"]
        return answer(text, [{"tool": "emergency_numbers", "available": True}], **extra)
    # A problem someone mentions is offered for reporting, never filed on its own.
    if happening and problem[0] != "traffic_congestion":
        spot = _place_in(q, here)[1]
        spot = spot.title() if spot and spot.islower() else spot
        near = "" if not spot else f" near {spot}" if lang == "en" else f", {spot} के पास"
        return answer(say["report_offer"].format(problem=word(lang, problem[1]), near=near), [{"tool": "offer_report", "available": True}],
                      suggestions=[offer(problem, spot)])

    # 2. A new report. Only when someone clearly asks to report, never because a question mentions an accident.
    if wants_report and not problem and not re.search(r"\b(my|the|a) report\b", q, re.IGNORECASE):
        bare = re.fullmatch(r"\W*(i want to |please )?(report|complain|complaint)( a| an| the)?( road)?( problem| issue| something)?\W*", q, re.IGNORECASE)
        return answer(say["report_what" if bare else "report_cant"], [{"tool": "submit_incident_report", "available": True, "status": "needs_problem"}])
    if wants_report and problem and db is not None:
        place, asked = _place_in(q, here)
        said = word(lang, problem[1])
        if not place and (asked or not knows_where):
            return answer((say["emergency"] if problem[0] == "accident" else "") + say["report_where"].format(problem=said if lang == "hi" else said.lower()), [{"tool": "submit_incident_report", "available": True, "status": "needs_location"}],
                          needs_place=True, complete_with=f"Report {problem[1].lower()} near {{place}}")
        lat, lon, where = place or (*here, f"your location, {_resolve_city(*here)['name']}")
        reference = f"INC-{datetime.now(timezone.utc).year}-{uuid.uuid4().hex[:6].upper()}"
        db.add(CityAlert(public_id=reference, title=f"{problem[1]} near {where}"[:200], description=original, category="incident", severity="high" if problem[0] == "accident" else "medium", status="submitted", latitude=lat, longitude=lon, starts_at=datetime.now(timezone.utc)))
        db.commit()
        result = {"tool": "submit_incident_report", "available": True, "reference_id": reference, "incident_type": problem[0], "location": where, "coordinates": [lat, lon], "status": "submitted"}
        text = say["report_saved"].format(problem=said, place=where if place else say["your_location"] if lang == "hi" else where, ref=reference)
        return answer((say["emergency"] if problem[0] == "accident" else "") + text, [result])

    now = datetime.now(INDIA).replace(tzinfo=None)
    q = read_trip(meant or same_as_before(q, recent) or q)
    when = asked_time(q, now)
    wants_air = bool(re.search(r"\b(aqi|air|pollut\w*|pm\s*2\.?5|pm\s*10|smog|breath\w*|mask)\b", q, re.IGNORECASE))
    wants_traffic = bool(re.search(r"\b(traffic|congest\w*|jam(s|med)?|busy|heavy|slow|delays?|rush hour)\b", q, re.IGNORECASE))
    outing = None if re.search(r"\bfrom\s+\S.*\bto\s+\S|\b(route|reach|directions?|how far)\b", q, re.IGNORECASE) or (wants_traffic and not who_in(q)) else outdoor_question(q, timed=bool(when))

    # 3a. "Bike or metro?", with the health condition if they gave one, now or earlier in this chat
    options = [] if wants_report else travel_choice(q, translated=q != original)
    if options:
        who = who_in(q)
        earlier = None if who else next((found for found in (who_in(plain_english(text)) for text in reversed(recent or [])) if found), None)
        trip = re.search(r"\bfrom\s+\S.*\bto\s+\S", q, re.IGNORECASE)
        place = None if trip else _place_in(q, here, strict=True)[0]
        if not place and not has_location and not trip:
            return answer(say["ask_place"], [])
        lat, lon, name = place or (*here, _resolve_city(*here)["name"])
        routes = None
        if trip:
            trip_text = re.sub(r"[\s,]*\b(?:by|on|in|take|using)?\s*(?:the |a |an )?(?:metro|motor ?bike|bike|bicycle|cycle|scooter|scooty|car|cab|taxi|bus|auto|rickshaw)\b.*$", "", q[trip.start():], flags=re.IGNORECASE)
            start_lat, start_lon, to_lat, to_lon, _, _, _ = _extract_origin_destination(trip_text, *here, None, None)
            if to_lat is not None:
                lat, lon, name = start_lat, start_lon, _resolve_city(start_lat, start_lon)["name"]
                routes = analyze_routes(start_lat, start_lon, to_lat, to_lon, vehicle="two_wheeler" if "bike" in options else "auto" if "auto" in options else "car")
        air = get_aqi_snapshot(lat, lon)
        lines, no_metro = [], _resolve_city(lat, lon)["name"] == "Goa" and "metro" in options
        if no_metro:
            lines.append(say["no_metro"].format(place=place_word(lang, "Goa")))
            options = [option for option in options if option != "metro"]
        person, best = who or earlier, options[0] if options else "car"
        # Without an answer about the air, be careful rather than cheerful.
        dirty = not air["available"] or air["current"]["category"] not in ("Good", "Satisfactory")
        fits = {"best": MODE_WORDS[lang][best], "why": MODE_WHY[lang].get(best, ""), "who": WHO_WORDS[lang][person] if person else ""}
        exposed = ("auto", "bike", "cycle", "walk")
        in_the_open = [option for option in options if option in exposed and option != best]
        if len(options) < 2:
            kind = "choice_only_ok" if best not in exposed else "choice_only_bad" if dirty else "choice_open_ok"
            text = say[kind].format(**fits) if person else say["choice_dirty" if dirty else "choice_fine"].format(**fits)
        else:
            text = say["choice_at_risk" if person else "choice_dirty" if dirty else "choice_fine"].format(**fits)
            if in_the_open and (person or dirty):
                text += " " + say["choice_other"].format(others=say["or"].join("going on foot" if option == "walk" and lang == "en" else MODE_WORDS[lang][option] for option in in_the_open))
        text = re.sub(r" {2,}", " ", text).strip()
        lines.append("**" + text[2].upper() + text[3:])
        if air["available"]:
            lines.append(say["choice_air"].format(place=place_word(lang, name), aqi=air["current"]["aqi"], band=word(lang, air["current"]["category"])) + (" " + say["choice_mask"] if dirty and (person or air["current"]["category"] != "Moderate") else ""))
        if routes and routes["available"]:
            lines.append(say["choice_road"].format(km=routes["routes"][0]["distance_km"], time=minutes(routes["routes"][0]["estimated_duration_min"])))
        if "metro" in options:
            lines.append(say["choice_metro"])
        if earlier:
            lines.append(say["choice_earlier"].format(who=fits["who"]))
        results = [result for result in (air, routes) if result]
        return answer("\n".join(lines) + (say["health_note"] if person else ""), results, mode="live" if air["available"] else "unavailable", label=labels(results), city=_resolve_city(lat, lon)["name"])

    # 3b. Questions that need no live data, or that this app has no data for
    wanted = nearest_wanted(q)
    if wanted:
        q = re.sub(r"^(.*?\b(?:nearest|closest)\b.+?)\s+(?:to|from)\s+", r"\1 near ", q, flags=re.IGNORECASE)
    if wanted and not re.search(r"\bmetro\b", q, re.IGNORECASE):
        place, asked = _place_in(q, here, strict=True)
        if asked and not place:
            return answer(say["not_found_place"].format(name=asked), [], weak="place")
        if not place and not knows_where:
            return answer(say["near_start"], [], needs_place=True, complete_with=f"nearest {wanted[0]} near {{place}}")
        from app.api.mobility import nearby_places
        lat, lon, name = place or (*here, say["your_location"])
        nearby = nearby_places(latitude=lat, longitude=lon, radius_m=2500, kind=wanted[2])
        found = [item for item in nearby["places"] if item["category"] in wanted[3]][:5]
        what = PLACE_HINDI[wanted[0]] if lang == "hi" else f"{wanted[0]}s"
        distance = lambda metres: f"{metres} m" if metres < 1000 else f"{metres / 1000:.1f} km"
        text = say["near_list"].format(what=what, place=name, items="\n".join(say["near_item"].format(name=item["name"], km=distance(item["distance_meters"])) for item in found)) if found else say["near_none" if nearby["places"] else "near_busy"].format(what=what, place=name)
        return answer(text, [{"tool": "nearby_places", "available": bool(found), "data_mode_label": "OpenStreetMap"}])
    who_said = who_in(q)
    if who_said and re.fullmatch(r"\W*(i|my \w+|he|she|we)\b.{0,40}\b(have|has|had|is|am|are)\b.{0,40}", q, re.IGNORECASE) and not original.endswith("?") and not outdoor_question(q):
        return answer(say["noted"], [])
    cities = [name for name in CITY_CENTRES if name not in ("new delhi", "bangalore") and re.search(rf"\b{name}\b", q, re.IGNORECASE)]
    every_city = bool(re.search(r"\b(which|what) city\b", q, re.IGNORECASE))
    if (wants_air or re.search(r"\bcompare\b", q, re.IGNORECASE)) and (len(cities) > 1 or every_city) and outing is None:
        names = cities if len(cities) > 1 else ["lucknow", "delhi", "goa", "kanpur", "mumbai"]
        with ThreadPoolExecutor(max_workers=5) as pool:
            found = [(name.title(), air) for name, air in zip(names, pool.map(lambda name: get_aqi_snapshot(*CITY_CENTRES[name]), names)) if air["available"]]
        if len(found) > 1:
            found.sort(key=lambda item: item[1]["current"]["aqi"])
            close = found[1][1]["current"]["aqi"] - found[0][1]["current"]["aqi"] < 10
            head = say["compare_same"] if close and len(found) == 2 else say["compare"].format(best=place_word(lang, found[0][0]))
            return answer(head + "\n" + "\n".join(say["compare_item"].format(place=place_word(lang, name), aqi=air["current"]["aqi"], band=word(lang, air["current"]["category"])) for name, air in found), [air for _, air in found], label=labels([found[0][1]]))
    general = None if outing or (meant and wants_air) else everyday_answer(q, lang)
    if general:
        return answer(general, [])
    if wants_air and re.search(r"\bwhy\b", q, re.IGNORECASE):
        place, _ = _place_in(re.sub(r"\bso bad\b|\bbad\b", "", q), here, strict=True)
        lat, lon, name = place or (*here, _resolve_city(*here)["name"])
        air = get_aqi_snapshot(lat, lon)
        if air["available"]:
            pollutant = air["current"]["dominant_pollutant"]
            return answer(say["why_air"].format(place=place_word(lang, name), aqi=air["current"]["aqi"], band=word(lang, air["current"]["category"]), main=POLLUTANT[lang].get(pollutant, pollutant)), [air], label=labels([air]))
    best_time = False
    # "Best time for a walk?" and "when is the air cleanest?": the rest of today, or tomorrow once it is late.
    if re.search(r"\b(best|good|right) time\b.*\b(walk|run|jog|exercise|out|outside|outdoors?|cycling)\b|\b(when|what time)\b.*\b(air|aqi)\b.*\b(clean\w*|best|good)\b|^\W*best time\W*$", q, re.IGNORECASE):
        # "A morning walk" asked at 4 pm is about tomorrow morning.
        part = when if when and when["part"] else None
        later = when["day"] if when else 0
        if later == 0 and now.hour + 1 > (part["last"] if part else 18):
            later = 1
        when = {"date": (now + timedelta(days=later)).date(), "first": max(part["first"] if part else 6, 0 if later else now.hour + 1), "last": part["last"] if part else 20, "day": later, "part": part["part"] if part else None, "clock": False}
        outing, best_time = outing or {"who": None}, True

    # 3. "Is it safe for my father to go out tomorrow morning?", or the air at a later time
    if outing or (wants_air and when and not wants_traffic):
        place, asked = _place_in(q, here, strict=bool(outing))
        if asked and not place and not outing:
            return answer(say["not_found_place"].format(name=asked), [], weak="place")
        if when and when["day"] > 2:
            return answer(say["too_far"], [])
        if not place and outing and not meant:      # "go to Aminabad market": a name, so not "go to work"
            named = re.search(r"\b(?:to|visit) (?:the )?((?:[A-Z][\w'-]*\s?){1,4})", original)
            place = find_place(named.group(1).strip(), here) if named else None
        if not place and not has_location:
            return answer(say["ask_place"], [])
        lat, lon, name = place or (*here, _resolve_city(*here)["name"])
        outlook = get_air_outlook(lat, lon, when)
        if not outlook["available"]:
            return answer(say["no_air"].format(place=place_word(lang, name)), [outlook], mode="unavailable")
        who = (outing or {}).get("who")
        main = lambda result: POLLUTANT[lang].get(result["main_pollutant"], result["main_pollutant"])
        text = say["outlook_pm" if outlook["main_pollutant"] == "PM2.5" else "outlook"].format(place=place_word(lang, name), when=when_label(lang, when), date=day_label(lang, datetime.fromisoformat(outlook["date"])), aqi=outlook["aqi"], band=word(lang, outlook["category"]), main=main(outlook), pm25=outlook["pm25_ug_m3"], verdict=outdoor_verdict(lang, outlook["advice_band"], who))
        text += say["worse_then"] if outlook["worse_than_day"] else ""
        if best_time and outlook["cleanest_hour"] is not None:
            text = say["best_time"].format(when=when_label(lang, {**when, "part": None}), hour=hour_label(lang, outlook["cleanest_hour"])) + text
        text += say["cleanest"].format(hour=hour_label(lang, outlook["cleanest_hour"])) if when and not best_time and outlook["cleanest_hour"] is not None else ""
        # After midnight, "tomorrow morning" often means the morning that is a few hours away. Give both.
        if when and when["day"] == 1 and now.hour < 5 and now.hour <= when["last"] and re.search(r"\btomorrow\b", q, re.IGNORECASE):
            coming = {**when, "day": 0, "date": now.date()}
            nearer = get_air_outlook(lat, lon, coming)
            if nearer["available"]:
                text += say["coming"].format(when=when_label(lang, coming), date=day_label(lang, now), aqi=nearer["aqi"], band=word(lang, nearer["category"]), main=main(nearer))
        text += say["health_note"] if who else say["general_note"] if outing else ""
        return answer(text, [outlook], label=labels([outlook]), city=_resolve_city(lat, lon)["name"])

    q = re.sub(r"^\W*(please )?(take me|i want to go|i need to go|i have to go|let.?s go|how long( does it take)?|how far( is it)?)\s+to\s+(the )?", "route to ", q, flags=re.IGNORECASE)
    q = re.sub(r"^\W*how far (away )?is (the )?(.+?)( from here)?\W*$", r"route to \3", q, flags=re.IGNORECASE)
    leaving = bool(re.search(r"\b(best|what|which|right) time\b.*\b(leave|go|start)\b|\bwhen (should|to|do)\b.*\b(leave|go|start)\b", q, re.IGNORECASE))
    if leaving:
        q = re.sub(r"^.*?\b(?:leave|go|start)\b\s+(?:for|to)\s+(the )?", "route to ", q, flags=re.IGNORECASE)
    lat, lon, to_lat, to_lon, from_name, to_name, unknown = _extract_origin_destination(q, *here, dest_latitude, dest_longitude)
    wants_route = to_lat is not None or bool(unknown) or bool(re.search(r"\b(routes?|directions?|navigate|how (do|to|can) .*(reach|get|go))\b", q, re.IGNORECASE))

    # 4. Route
    by_bus = bool(re.search(r"\bbus(es)?\b", q, re.IGNORECASE)) and from_name and to_lat is not None
    if re.search(r"\b(metro|bus(es)?)\b", q, re.IGNORECASE) and not by_bus:
        return answer(say["metro"], [{"tool": "open_transit_page", "available": True, "page": "/citizen/transit"}])
    if wants_route:
        if unknown:
            return answer(say["not_found_route"].format(names=say["or"].join(unknown), first=unknown[0]), [{"tool": "get_route_options", "available": True, "status": "place_not_found"}], needs_destination=True, weak="place")
        if to_lat is None:
            return answer(say["ask_both"], [{"tool": "get_route_options", "available": True, "status": "needs_destination"}], needs_destination=True)
        if not from_name and not knows_where:
            return answer(say["ask_start"].format(end=to_name), [{"tool": "get_route_options", "available": True, "status": "needs_origin"}], needs_destination=False, needs_place=True, complete_with=f"from {{place}} to {to_name}")
        travel = "walking" if re.search(r"\b(walk|walking|on foot)\b", q, re.IGNORECASE) else "cycling" if re.search(r"\b(cycle|cycling|bicycle)\b", q, re.IGNORECASE) else "driving"
        vehicle = "e_rickshaw" if re.search(r"\be-?\s?rickshaw\b", q, re.IGNORECASE) else "auto" if re.search(r"\b(auto|rickshaw)\b", q, re.IGNORECASE) else "two_wheeler" if re.search(r"\b(motor ?bike|bike|scooter|scooty|two[- ]wheeler)\b", q, re.IGNORECASE) else "car"
        routes, air = analyze_routes(lat, lon, to_lat, to_lon, mode=travel, vehicle=vehicle), get_aqi_snapshot(to_lat, to_lon)
        start, end = from_name or say["your_location"], to_name or say["your_destination"]
        if not routes["available"]:
            return answer(say["no_route"].format(start=start, end=end, km=routes["straight_line_km"]), [routes], mode="unavailable", label=routes["data_mode_label"])
        best = routes["routes"][0]
        lines = [f"**{start} → {end}**", say["fastest"].format(how=say[travel], km=best["distance_km"], time=minutes(best["estimated_duration_min"])) + (say["co2"].format(kg=f"{best['co2_estimate_g'] / 1000:.1f}", vehicle=say["by_" + vehicle]) if travel == "driving" and best.get("co2_estimate_g") else "." if lang == "en" else "।")]
        lines += [say["other_route"].format(n=i, km=r["distance_km"], time=minutes(r["estimated_duration_min"])) for i, r in enumerate(routes["routes"][1:], 1)]
        if air["available"]:
            lines.append(say["air_there"].format(aqi=air["current"]["aqi"], band=word(lang, air["current"]["category"])))
        lines.append(say["route_note"])
        if by_bus:
            lines.insert(0, say["no_fare"])
        if leaving:
            lines.insert(0, say["traffic_now_only"].split(". ")[0].split("। ")[0] + ("." if lang == "en" else "।"))
        return answer("\n".join(lines), [routes, air], label=labels((routes, air)), routes=routes["routes"], needs_destination=False, city=_resolve_city(lat, lon)["name"])

    busy_road = re.search(r"\bis (?:there |the )?(?:a jam on |traffic on )?(.{3,50}?) (?:road )?(?:busy|jammed|blocked|crowded|clear|congested)\b", q, re.IGNORECASE)
    wants_traffic = wants_traffic or bool(re.search(r"\b(which|what) roads?\b.*\b(avoid|busy|clear|free)\b", q, re.IGNORECASE)) or bool(busy_road)
    if not (wants_air or wants_traffic):
        greeting = re.fullmatch(r"\W*(hi+|hello|hey|namaste|namaskar|good (morning|evening|afternoon)|help|menu|who are you|what (can|do) you do|kaise ho|नमस्ते|हेलो|हैलो)\W*", original, re.IGNORECASE)
        return answer(weak=None if greeting else "unread", results=[], text=(say["if_urgent"] if re.fullmatch(r"\W*help\W*", original, re.IGNORECASE) else "" if greeting else say["unsure"]) + say["help"])

    # 5. Traffic and air for one place, now
    place, asked = _place_in(q, here)
    if busy_road and not place:
        place, asked = find_place(busy_road.group(1), here), None
    if asked and not place:
        return answer(say["not_found_place"].format(name=asked), [], weak="place")
    if not place and not has_location:
        return answer(say["ask_place"], [])
    lat, lon, name = place or (*here, _resolve_city(*here)["name"])
    name = place_word(lang, name)
    results, parts = [], []
    if wants_traffic:
        traffic = get_traffic_snapshot(lat, lon)
        results.append(traffic)
        if when and (when["day"] > 0 or when["first"] > now.hour):
            parts.append(say["traffic_now_only"])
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

    return answer("\n\n".join(parts), results, mode="live" if any(r["available"] for r in results) else "unavailable", label=labels(results), city=_resolve_city(lat, lon)["name"])
