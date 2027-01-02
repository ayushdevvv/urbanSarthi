"""Operator assistant: citizen reports, measured signal-plan results, traffic and air."""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.models import CityAlert
from app.services.agent_engine import CITY_CENTRES, _resolve_city, get_aqi_snapshot, get_traffic_snapshot, recommend_signal_strategy
from app.services.signal_comparison import comparison_summaries, load_comparisons
from app.services.agents.base import AgentExecutionResult, get_llm_provider
from app.services.agents.citizen_words import MONTHS, WORDS, is_devanagari, is_hinglish, place_word
from app.services.agents.staff_words import PLAN_HINDI, SITUATIONS, TRAFFIC_HINDI, general_answer, staff_english
from app.services.agents.understand import understand

HELP = (
    "Ask me about:\n\n• **Reports** – “which citizen reports need attention?”\n• **Signal plans** – “which plan works best?” or “what does the evening plan do?”\n"
    "• **Forecast** – “how good is the queue forecast?”\n• **Traffic or air** – “traffic now”, “air quality now”"
)


HELP_HI = (
    "मुझसे पूछें:\n\n• **शिकायतें** – “कितनी शिकायतें बाक़ी हैं?”\n• **सिग्नल योजनाएँ** – “सबसे अच्छी योजना कौन सी है?” या “कौन सी योजना न चुनें?”\n"
    "• **यातायात या हवा** – “लखनऊ में ट्रैफ़िक”, “कानपुर की हवा”\n• **सेंसर** – “सेंसर चल रहा है?”"
)


def _words(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def _plan_named_in(question: str, by_first_word: bool = True) -> dict | None:
    """The plan a question names: the full name first ("off-peak" and "off peak" are the same), then its first word."""
    asked, plans = f" {_words(question)} ", comparison_summaries()
    whole = next((plan for plan in plans if f" {_words(plan['name'])} " in asked), None)
    return whole or (next((plan for plan in plans if f" {_words(plan['name']).split()[0]} " in asked), None) if by_first_word else None)


# Always a pair or a heading, so that "traffic in South Delhi" is not taken for a direction.
_AXES = {name: rf"({a} (to )?{b}|{b} (to )?{a}|{a[0]} ?{b[0]}|({a}|{b}) ?(bound|side|road)|from the ({a}|{b}))\b" for name, a, b in (("north_south", "north", "south"), ("east_west", "east", "west"))}
_BUSY, _QUIET = r"\b(heavy|heavier|busy|busier|jam\w*|congest\w*|more|most|packed|rush|peak|slow|queues?|long)\b", r"\b(light|lighter|empty|clear|quiet|less|low|free|little|few)\b"


def _traffic_described(question: str) -> str | None:
    """The kind of traffic a question describes, named as in the measured results, or None.

    "heavy east–west" and "north-south is empty but east-west is packed" both mean the east-west road is the busy one.
    """
    low = question.lower()
    weight = {"north_south": 0, "east_west": 0}
    busy = True
    for joiner, part in re.findall(r"(^|[,.;]|\bbut\b|\bwhile\b|\band\b|\bthan\b)(.*?)(?=$|[,.;]|\bbut\b|\bwhile\b|\band\b|\bthan\b)", low):
        text = _words(part)
        busy = not busy if joiner == "than" else True if re.search(_BUSY, text) else False if re.search(_QUIET, text) else busy
        for axis, pattern in _AXES.items():
            if re.search(rf"\b{pattern}", text):
                weight[axis] = 2 if busy else -1
    words = _words(low)
    if re.search(r"\b(both|all) (directions?|roads?|sides?|ways|four)\b|\bevery (direction|side)\b", words) or weight["north_south"] == weight["east_west"] == 2:
        return "Busy in both directions"
    if max(weight.values()) > 0 or min(weight.values()) < 0:
        return "Heavy north–south flow" if weight["north_south"] > weight["east_west"] else "Heavy east–west flow"
    if re.search(r"\btraffic\b", words) and not re.search(_BUSY, words):
        if re.search(_QUIET, words):
            return "Light night traffic"
        if re.search(r"\b(moderate|normal|medium|average)\b", words):
            return "Moderate traffic"
    return None


def _best_for(traffic: str) -> dict:
    return min((plan for plan in comparison_summaries() if plan["demand_label"] == traffic), key=lambda plan: plan["change_percent"]["avg_wait_s"])


def _plan_lines(plan: dict) -> str:
    change = plan["change_percent"]
    return f"• Average wait {_signed(change['avg_wait_s'])} ({plan['baseline']['avg_wait_s']:.0f} s → {plan['plan']['avg_wait_s']:.0f} s)\n• Queue {_signed(change['avg_queue'])}\n• CO₂ {_signed(change['co2_kg'])}"


def _in(traffic: str) -> str:
    return "when both directions are busy" if traffic == "Busy in both directions" else f"in {traffic.lower()}"


def _longer(plan: dict) -> bool:
    return plan["change_percent"]["avg_wait_s"] >= 1


def _reasons(plan: dict) -> list[str]:
    """Why a plan did well or badly, from its own timings.

    Both causes of a longer wait were checked in SUMO: giving Off-peak's two roads equal green turned it from worse
    into better than fixed timing, and so did removing the long yellow and all-red gaps of School zone, Market area and Rainy weather.
    """
    fixed, traffic = {"green": 42, "lost": 6, "cycle": 90}, load_comparisons()["demand"][plan["demand"]]
    green = {phase["movement"]: phase["green_seconds"] for phase in plan["phases"]}
    yellow = {phase["movement"]: phase["yellow_seconds"] for phase in plan["phases"]}
    cycle = plan["cycle_seconds"]
    flow = {"north_south": traffic["ns"], "east_west": traffic["ew"]}
    label = {"north_south": "north–south", "east_west": "east–west"}
    per_hour = lambda seconds, of: seconds * 60 / of
    lost, lost_fixed = per_hour(cycle - sum(green.values()), cycle), per_hour(fixed["lost"], fixed["cycle"])
    green_fixed = per_hour(fixed["green"], fixed["cycle"])
    found = []
    if _longer(plan):
        short = min(green, key=green.get)
        minutes = per_hour(green[short], cycle)
        if len(set(green.values())) > 1 and minutes < green_fixed - 3:
            same = ", although it carries as much traffic as the other road" if len(set(flow.values())) == 1 else ""
            found.append(f"The {label[short]} road gets green for about {minutes:.0f} minutes of every hour, against {green_fixed:.0f} with fixed timing{same}.")
        if lost > lost_fixed + 2:
            found.append(f"Yellow and all-red take about {lost:.0f} minutes of every hour, against {lost_fixed:.0f} with fixed timing. Nobody moves then. Those gaps are there for safety, so don’t cut them just to save time.")
    else:
        busy = max(flow, key=flow.get)
        if len(set(flow.values())) > 1 and per_hour(green[busy], cycle) > green_fixed + 2:
            found.append(f"The busy {label[busy]} road gets green for about {per_hour(green[busy], cycle):.0f} minutes of every hour, against {green_fixed:.0f} with fixed timing.")
        red = {axis: cycle - green[axis] - yellow[axis] for axis in green}
        if red[busy] < 45 - 5:
            found.append(f"Each red light on {'that road' if found else 'either road' if len(set(red.values())) == 1 else f'the {label[busy]} road'} lasts {red[busy]} seconds instead of 45.")
    return found


def _why(plan: dict) -> str:
    change, where = plan["change_percent"]["avg_wait_s"], _in(plan["demand_label"])
    if abs(change) < 1:
        return f"**{plan['name']}** made no real difference to waiting {where}, against fixed 42/42 timing."
    text = f"**{plan['name']}** made the average wait {abs(change):.0f}% {'longer' if change > 0 else 'shorter'} than fixed 42/42 timing, {where}."
    reasons = _reasons(plan)
    return text + ("\n\nWhy:\n" + "\n".join(f"• {reason}" for reason in reasons) if reasons else "")


def _to_avoid(traffic: str | None) -> str:
    """The plans that made waiting longer, worst first, for one kind of traffic or for all of them."""
    plans = [plan for plan in comparison_summaries() if traffic in (None, plan["demand_label"])]
    bad = sorted((plan for plan in plans if _longer(plan)), key=lambda plan: -plan["change_percent"]["avg_wait_s"])
    if not bad:
        return f"None of the plans tested {_in(traffic)} made waiting longer, so there is none to avoid there."
    worst, others = bad[0], bad[1:]
    text = f"Avoid **{worst['name']}**" + (" most of all" if others else "") + f". {_why(worst).replace(f'**{worst["name"]}**', "It", 1)}"
    if others:
        text += "\n\nThese also made waiting longer:\n" + "\n".join(f"• {plan['name']}: {_signed(plan['change_percent']['avg_wait_s'])}" + ("" if traffic else f", {_in(plan['demand_label'])}") for plan in others)
    return text


_METRICS = (("co2_kg", r"\b(co\s?2|carbon|emissions?|pollution|pollut\w*|fuel)\b", "CO₂", "CO₂"), ("avg_queue", r"\bqueues?\b", "the queue", "कतार"), ("completed_in_hour", r"\b(trips|throughput|most vehicles)\b", "trips finished", "पूरी यात्राएँ"))


def _both_named(question: str) -> list[dict]:
    asked = f" {_words(question)} "
    return [plan for plan in comparison_summaries() if f" {_words(plan['name'])} " in asked]


def _timings(plan: dict, lang: str) -> str:
    green = {phase["movement"]: phase["green_seconds"] for phase in plan["phases"]}
    gap = plan["phases"][0]
    if lang == "hi":
        return f"**{PLAN_HINDI[plan['name']]}** में उत्तर–दक्षिण सड़क को {green['north_south']} सेकंड और पूर्व–पश्चिम को {green['east_west']} सेकंड हरी बत्ती मिलती है। पूरा चक्र {plan['cycle_seconds']} सेकंड का है। तय समय में दोनों को 42 सेकंड मिलते हैं।"
    return (f"**{plan['name']}** gives the north–south road {green['north_south']} seconds of green and the east–west road {green['east_west']}, with {gap['yellow_seconds']} seconds of yellow and "
            f"{gap['all_red_seconds']} of all-red after each. One cycle takes {plan['cycle_seconds']} seconds. Fixed timing gives both roads 42.")


def _percent_hindi(value: float) -> str:
    return f"{abs(value):.0f}% {'ज़्यादा' if value > 0 else 'कम'}" if abs(value) >= 1 else "लगभग उतना ही"


def _compare_plans(plans: list[dict], lang: str) -> str:
    if lang == "hi":
        return "तय समय वाले सिग्नल के मुक़ाबले:\n" + "\n".join(f"• **{PLAN_HINDI[plan['name']]}** ({TRAFFIC_HINDI[plan['demand_label']]}): इंतज़ार {_percent_hindi(plan['change_percent']['avg_wait_s'])}, CO₂ {_percent_hindi(plan['change_percent']['co2_kg'])}" for plan in plans[:3])
    lines = [f"• **{plan['name']}** ({plan['demand_label'].lower()}): wait {_signed(plan['change_percent']['avg_wait_s'])}, queue {_signed(plan['change_percent']['avg_queue'])}, CO₂ {_signed(plan['change_percent']['co2_kg'])}" for plan in plans[:3]]
    same = len({plan["demand_label"] for plan in plans[:3]}) == 1
    return "Against fixed 42/42 timing:\n" + "\n".join(lines) + ("" if same else "\n\nThey were tested in different kinds of traffic, so pick the one that matches yours.")


def _right_now(lang: str) -> str:
    best = {traffic: _best_for(traffic) for traffic in dict.fromkeys(plan["demand_label"] for plan in comparison_summaries())}
    lines = [f"• {traffic}: " + (f"**{plan['name']}** ({_signed(plan['change_percent']['avg_wait_s'])} waiting)" if plan["change_percent"]["avg_wait_s"] <= -1 else "keep fixed timing") for traffic, plan in best.items()]
    if lang == "hi":
        return "आपके चौराहे पर कौन सी सड़क व्यस्त है, यह मुझे नहीं दिखता। देखकर चुनें:\n" + "\n".join(f"• {TRAFFIC_HINDI[traffic]}: " + (f"**{PLAN_HINDI[plan['name']]}**" if plan["change_percent"]["avg_wait_s"] <= -1 else "तय समय ही रखें") for traffic, plan in best.items())
    return "I can’t see which road is busier at your junction, so choose by what you see:\n" + "\n".join(lines)


def _sensor_status(db: Session, lang: str) -> str | None:
    """The newest reading from our own sensor, in plain words. The position is not mentioned."""
    from sqlalchemy import text as sql
    from sqlalchemy.exc import SQLAlchemyError
    try:
        rows = db.execute(sql("SELECT device_id, received_at, payload FROM field_live ORDER BY id DESC LIMIT 50")).all()
    except SQLAlchemyError:
        db.rollback()
        return None
    row = next((row for row in rows if not row[0].upper().startswith("TEST")), None)
    if not row:
        return None
    seen, reading = datetime.fromisoformat(row[1]), json.loads(row[2])
    minutes = (datetime.now(timezone.utc) - seen).total_seconds() / 60
    pm = reading.get("pm25_ug_m3")
    when = seen.astimezone(timezone(timedelta(hours=5, minutes=30)))
    if lang == "hi":
        value = "PM2.5 का मान नहीं आया" if pm is None else f"PM2.5 {pm:.0f} µg/m³" if 0 <= pm <= 1000 else "PM2.5 का मान सेंसर की सीमा से बाहर था, इसलिए इसे ख़राबी मानें"
        return f"**सेंसर अभी {'चालू' if minutes < 2 else 'बंद'} है।** आख़िरी माप {when.day} {MONTHS['hi'][when.month - 1]}, {when:%H:%M} बजे: {value}।"
    value = "no PM2.5 value" if pm is None else f"PM2.5 {pm:.0f} µg/m³" if 0 <= pm <= 1000 else "a PM2.5 value beyond what the sensor can measure, so treat it as a fault"
    state = "**The sensor is on.**" if minutes < 2 else "**The sensor is off.**"
    return f"{state} Its last reading was on {when.day} {when:%b}, {when.hour % 12 or 12}:{when:%M} {'am' if when.hour < 12 else 'pm'}: {value}."


_GRID_HINDI = "\n\nयह SUMO सिमुलेशन का नतीजा है, असली चौराहे का नहीं।"
_GRID_NOTE = "\n\nMeasured in SUMO on a sample road grid, not a real junction."


def _signed(value: float) -> str:
    return f"{value:+.0f}%".replace("-", "−") if abs(value) >= 1 else "no real change"


def run_authority_agent(query: str, db: Session | None = None, latitude: float = 28.6139, longitude: float = 77.2090, action_type: str | None = None, action_payload: dict[str, Any] | None = None, language: str | None = None, recent: list[str] | None = None) -> dict[str, Any]:
    """Our own rules answer first. The language model, when a key is set, only says what a question means that they could not read."""
    asked = dict(db=db, latitude=latitude, longitude=longitude, action_type=action_type, action_payload=action_payload, language=language)
    found = _by_rules(query, **asked)
    if not found.pop("weak", None) or action_type:
        return found
    understood = understand(query.strip(), recent, "authority", "hi" if is_devanagari(query) or is_hinglish(query) or language == "hi" else "en") or {}
    engine = {"mode": "llm", "model": get_llm_provider()[2]}
    if understood.get("rewrite"):
        better = _by_rules(query, meant=understood["rewrite"], **asked)
        if not better.pop("weak", None):
            return {**better, "llm_engine": engine}
    return {**found, "response": understood["answer"], "llm_engine": engine} if understood.get("answer") else found


def _by_rules(query: str, db: Session | None, latitude: float, longitude: float, action_type: str | None, action_payload: dict[str, Any] | None, language: str | None, meant: str | None = None) -> dict[str, Any]:
    """`meant` is the same question in plainer words. The result has "weak" when all it could give was the help text."""
    lang = "hi" if is_devanagari(query) or is_hinglish(query) or language == "hi" else "en"
    q = meant or staff_english(query.strip())
    results: list[dict[str, Any]] = []
    parts: list[str] = []
    extra: dict[str, Any] = {"incidents": None, "simulation": None, "signal_strategy": None}
    has = lambda pattern: bool(re.search(pattern, q, re.IGNORECASE))

    if action_type == "update_incident_status" and action_payload and db is not None:
        reference, new_status = str(action_payload.get("report_id", "")).upper(), action_payload.get("new_status", "reviewing")
        alert = db.query(CityAlert).filter(CityAlert.public_id == reference).first()
        if not alert or new_status not in {"submitted", "reviewing", "verified", "resolved", "dismissed"}:
            parts.append(f"I couldn't update **{reference}**. Check the report number and the new status.")
            results.append({"tool": "update_incident_status", "available": False})
        else:
            old, alert.status = alert.status, new_status
            alert.resolution_note = action_payload.get("notes") or alert.resolution_note
            db.commit()
            parts.append(f"Report **{reference}** changed from {old} to **{new_status}**.")
            results.append({"tool": "update_incident_status", "available": True, "reference_id": reference, "old_status": old, "new_status": new_status})
    else:
        named_city = next((name for name in CITY_CENTRES if has(rf"\b{name}\b")), None)
        if named_city:
            latitude, longitude = CITY_CENTRES[named_city]
        pair = _both_named(q)
        situation = next((plan for pattern, plan in SITUATIONS if has(pattern)), None) if has(r"\b(plans?|signals?|timing)\b|\b(what|which)\b.*\b(run|use|do|set|pick|choose|now)\b|\bwe have\b") and not pair and not has(r"\b(reports?|complaints?|air|aqi|sensors?|forecast|speeds?)\b") else None
        # "School is closing and north-south is heavy": which road is heavy says more than the place does.
        situation = None if situation and has(r"\b(north|south|east|west|both directions)\b") and _traffic_described(q) else situation
        if situation:
            q = f"{q} plan {situation}"
        metric = next((item for item in _METRICS if has(item[1])), None) if has(r"\b(which|what|best|most|least|shortest|lowest)\b") and has(r"\bplans?\b") and not pair and not situation else None
        general = general_answer(q, lang) if not pair and not situation and not metric else None
        special = None
        if general:
            special = general
        elif has(r"\bsensors?\b"):
            special = (_sensor_status(db, lang) if db is not None else None) or ("No sensor has sent a reading yet." if lang == "en" else "अभी किसी सेंसर ने कोई माप नहीं भेजी।")
            results.append({"tool": "sensor_status", "available": True, "data_mode_label": "Our own sensor"})
        elif len(pair) > 1:
            special = _compare_plans(pair, lang) + (_GRID_HINDI if lang == "hi" else _GRID_NOTE)
        elif metric and not has(r"\b(avoid|worst|worse)\b"):
            best = (max if metric[0] == "completed_in_hour" else min)(comparison_summaries(), key=lambda plan: plan["change_percent"][metric[0]])
            special = f"**{best['name']}** did best for {metric[2]}: {_signed(best['change_percent'][metric[0]])} against fixed 42/42 timing, {_in(best['demand_label'])}. Its average wait changed by {_signed(best['change_percent']['avg_wait_s'])}.{_GRID_NOTE}"
            if lang == "hi":
                special = f"{metric[3]} के लिए **{PLAN_HINDI[best['name']]}** सबसे अच्छी रही: {_percent_hindi(best['change_percent'][metric[0]])}, {TRAFFIC_HINDI[best['demand_label']]}।{_GRID_HINDI}"
        elif pair and has(r"\b(green|red|yellow|seconds|cycle|timings?|how long)\b"):
            special = _timings(pair[0], lang)
        elif (has(r"\b(plan|timing)\b") and has(r"\b(right now|now|currently|at the moment)\b") or has(r"^\W*what (should|do|can) (i|we) (do|run|use|set)( (right )?now| today)?\W*$")) and not situation and not _traffic_described(q) and not pair:
            special = _right_now(lang) + (_GRID_HINDI if lang == "hi" else _GRID_NOTE)
        if special:
            parts.append(special)
            if not results:
                results.append({"tool": "signal_plan_results" if not general else "app_facts", "available": True, "finding": special})
            return _finish(query, parts, results, extra, lang)
        wants_reports = has(r"\b(incidents?|reports?|triage|complaints?|potholes?|accidents?|attention)\b")
        wants_signals = has(r"\b(signals?|plans?|timing|phases?|cycle|green|priority|simulat\w*|scenario|intervention|what.?if)\b")
        wants_forecast = has(r"\b(forecast|predict\w*|model|accura\w*|xgboost)\b")
        wants_traffic, wants_air = has(r"\b(traffic|congest\w*|jams?|hotspots?|speeds?|bottlenecks?)\b"), has(r"\b(aqi|air|pollut\w*|emissions?|pm\s*2\.?5)\b")

        # "Summarise the city for my briefing": what is waiting, the roads, the air and our sensor, all as they are now.
        briefing = has(r"\b(briefing|brief me|summar(y|i[sz]e\w*)|overview|catch me up|what.?s (happening|going on|new)|city status)\b") and not has(r"\b(plans?|signals?|forecast)\b")
        if briefing:
            wants_reports = wants_traffic = wants_air = True
            wants_signals = wants_forecast = False

        described = _traffic_described(q)
        # "Which plan should I avoid?" and "why is off-peak worse?" are about plans even when they don't say so.
        wants_why = has(r"\b(why|reasons?|causes?|explain|how come)\b")
        wants_avoid = not wants_why and has(r"\b(avoid|worst|worse|bad|skip|never use|stay away|(do not|don.?t|not|shouldn.?t|should not|must not) (\w+ ){0,2}(use|pick|choose|run))\b")
        wants_signals = wants_signals or bool((wants_why or wants_avoid) and _plan_named_in(q, by_first_word=False))
        wants_signals = wants_signals or bool(described and not wants_reports and not wants_air)
        # Someone who tells us what the traffic is like wants a plan for it, not a list of today's road speeds.
        wants_traffic = wants_traffic and not (described and wants_signals and not has(r"\b(now|live|current\w*|speeds?)\b"))

        if wants_reports and db is not None:
            rows = db.query(CityAlert).filter(CityAlert.category == "incident").order_by(CityAlert.starts_at.desc()).limit(50).all()
            order = {"critical": 0, "high": 1, "medium": 2, "low": 3}
            waiting = sorted((a for a in rows if a.status in ("submitted", "reviewing")), key=lambda a: order.get(a.severity, 4))
            extra["incidents"] = [{"reference_id": a.public_id, "title": a.title, "severity": a.severity, "status": a.status, "reported_at": a.starts_at.isoformat()} for a in (waiting or rows)[:8]]
            results.append({"tool": "list_incident_reports", "available": True, "waiting": len(waiting), "incidents": extra["incidents"]})
            parts.append((f"**{len(waiting)} citizen report{'s' if len(waiting) != 1 else ''} waiting**\n" + "\n".join(f"• {a.title} ({a.severity}) – {a.public_id}" for a in waiting[:4])) if waiting else "No citizen reports are waiting for review.")

        if wants_signals:
            strategy = recommend_signal_strategy()
            extra["signal_strategy"] = strategy
            named = _plan_named_in(q, by_first_word=not described)
            shown = named or (_best_for(described) if described and not wants_avoid else None)
            if shown:
                change = shown["change_percent"]
                extra["simulation"] = {"plan": shown["name"], "traffic": shown["demand_label"], "wait_change_percent": change["avg_wait_s"], "queue_change_percent": change["avg_queue"], "co2_change_percent": change["co2_kg"], "source": "SUMO, 5 runs, sample grid"}
            if named and wants_why:
                parts.append(_why(named) + _GRID_NOTE)
            elif named and wants_avoid:
                verdict = f"Yes, avoid it {_in(named['demand_label'])}." if _longer(named) else f"No need to avoid it {_in(named['demand_label'])}."
                parts.append(f"{verdict} {_why(named)}{_GRID_NOTE}")
            elif wants_avoid:
                parts.append(_to_avoid(described) + _GRID_NOTE)
            elif wants_why and described:
                parts.append(_why(shown) + _GRID_NOTE)
            elif named:
                text = f"**{named['name']}** against fixed 42/42 timing, {named['demand_label'].lower()}:\n{_plan_lines(named)}"
                if described and described != named["demand_label"]:
                    better = _best_for(described)
                    text += f"\n\nIt was tested {_in(named['demand_label'])}. But {_in(described)}, **{better['name']}** did best: average wait {_signed(better['change_percent']['avg_wait_s'])}."
                elif situation and _longer(named):
                    calm = _best_for(named["demand_label"])
                    text += f"\n\nIt is made for this, but it made waiting longer in our test. Ask “why is {named['name'].lower()} worse?” for the reason."
                    text += f" For the shortest wait {_in(named['demand_label'])}, **{calm['name']}** did best ({_signed(calm['change_percent']['avg_wait_s'])})." if calm["change_percent"]["avg_wait_s"] <= -1 else f" No plan beat fixed timing {_in(named['demand_label'])}."
                parts.append(text + _GRID_NOTE)
            elif shown and shown["change_percent"]["avg_wait_s"] <= -1:
                parts.append(f"Use **{shown['name']}**. It did best {_in(described)}, against fixed 42/42 timing:\n{_plan_lines(shown)}{_GRID_NOTE}")
            elif shown:
                parts.append(f"Keep the fixed 42/42 timing. None of our plans cut waiting {_in(described)}. The closest was **{shown['name']}**: average wait {_signed(shown['change_percent']['avg_wait_s'])}.{_GRID_NOTE}")
            else:
                best, worse = strategy["best"], strategy["worse_than_fixed"]
                parts.append(f"**{best['name']}** did best: average wait {_signed(best['wait_change_percent'])} and queue {_signed(best['queue_change_percent'])} against fixed 42/42 timing, {_in(best['traffic'])}.\n\n{len(worse)} of the 12 plans made waiting worse, so pick a plan that matches the traffic. Measured in SUMO on a sample road grid.")
            results.append({k: v for k, v in strategy.items()})
            results[-1]["simulation"] = extra["simulation"]
            if wants_why or wants_avoid:
                results[-1]["finding"] = parts[-1]

        if wants_forecast:
            from app.services.traffic_simulation import get_simulation_snapshot
            snap = get_simulation_snapshot()
            results.append({"tool": "get_queue_forecast", "available": True, **{k: v for k, v in snap.items() if k != "roads"}})
            m = snap["model_metrics"]
            parts.append(f"**Queue forecast check** (simulated grid): {snap['queue_now']} vehicles queued now, forecast {snap['predicted_queue_30min']} in 30 minutes, and the simulation then showed {snap['recorded_queue_30min']}.\nAcross 8 unseen runs it names the right jam level on {m['level_accuracy_percent']}% of roads.")

        if wants_traffic:
            traffic = get_traffic_snapshot(latitude, longitude)
            results.append(traffic)
            parts.append(f"**Traffic now, {traffic['city']}: {traffic['summary']['congestion_level'].lower()}**\n" + "\n".join(f"• {r['road']}: closed" if r["status"] == "Closed" else f"• {r['road']}: {r['status'].lower()}, {r['speed_kmph']} km/h (usually {r['usual_kmph']})" for r in traffic["roads"][:4]) if traffic["available"] else f"No live traffic to show. {traffic['note']}")
        if wants_air:
            air = get_aqi_snapshot(latitude, longitude)
            results.append(air)
            parts.append(f"**Air now, {_resolve_city(latitude, longitude)['name']}: AQI {air['current']['aqi']} ({air['current']['category']})**, mostly {air['current']['dominant_pollutant']}." if air["available"] else air["note"])

        if briefing and db is not None and (status := _sensor_status(db, lang)):
            parts.append(status)
            results.append({"tool": "sensor_status", "available": True, "data_mode_label": "Our own sensor", "finding": status})

    return _finish(query, parts, results, extra, lang, question=q)


def _hindi(results: list[dict[str, Any]], extra: dict[str, Any], question: str) -> str | None:
    """The same findings in Hindi. None when there is no Hindi wording for them."""
    lines: list[str] = []
    words = WORDS["hi"]
    for result in results:
        tool = result["tool"]
        if tool == "list_incident_reports":
            lines.append(f"**{result['waiting']} शिकायतें जाँच के लिए बाक़ी हैं।**" + "".join(f"\n• {item['title']} – {item['reference_id']}" for item in result["incidents"][:4]) if result["waiting"] else "अभी कोई शिकायत बाक़ी नहीं है।")
        elif tool == "recommend_signal_strategy":
            shown = next((plan for plan in comparison_summaries() if extra["simulation"] and plan["name"] == extra["simulation"]["plan"]), None)
            avoid = re.search(r"\b(avoid|worst)\b", question, re.IGNORECASE)
            plan = shown or (max if avoid else min)(comparison_summaries(), key=lambda plan: plan["change_percent"]["avg_wait_s"])
            change = plan["change_percent"]["avg_wait_s"]
            lead = "यह योजना न चुनें" if avoid and change >= 1 else "योजना" if change >= 1 else "यह योजना चुनें"
            lines.append(f"{lead}: **{PLAN_HINDI[plan['name']]}**। {TRAFFIC_HINDI[plan['demand_label']]}, तय समय वाले सिग्नल के मुक़ाबले औसत इंतज़ार " + (f"{abs(change):.0f}% {'ज़्यादा' if change > 0 else 'कम'} रहा" if abs(change) >= 1 else "लगभग उतना ही रहा")
                         + f" ({plan['baseline']['avg_wait_s']:.0f} से {plan['plan']['avg_wait_s']:.0f} सेकंड)।\n\nयह SUMO सिमुलेशन का नतीजा है, असली चौराहे का नहीं।")
        elif tool == "get_traffic_snapshot":
            city = place_word("hi", result.get("city", ""))
            lines.append(f"**{city} में अभी यातायात: {words.get(result['summary']['congestion_level'], result['summary']['congestion_level'])}**\n" + "\n".join(f"• {road['road']}: {words.get(road['status'], 'सामान्य')}" + ("" if road["status"] == "Closed" else f", {road['speed_kmph']} किमी/घंटा (आम तौर पर {road['usual_kmph']})") for road in result["roads"][:4]) if result["available"] else "अभी लाइव ट्रैफ़िक नहीं मिल रहा।")
        elif tool == "get_aqi_snapshot":
            lines.append(f"**{place_word('hi', _resolve_city(result['latitude'], result['longitude'])['name'])} की हवा अभी: AQI {result['current']['aqi']} ({words[result['current']['category']]})**, सबसे बड़ा कारण {result['current']['dominant_pollutant']}।" if result["available"] else "हवा की जानकारी अभी नहीं मिल रही।")
        elif tool == "sensor_status" and result.get("finding"):
            lines.append(result["finding"])
    return "\n\n".join(lines) or None


def _finish(query: str, parts: list[str], results: list[dict[str, Any]], extra: dict[str, Any], lang: str, question: str = "") -> dict[str, Any]:
    """The answer in the person's language."""
    plain = (_hindi(results, extra, question) if lang == "hi" and question else None) or "\n\n".join(parts) or (HELP_HI if lang == "hi" else HELP)
    return AgentExecutionResult(
        agent_role="authority", query=query, response_text=plain,
        steps=[{"step": i + 1, "tool": r["tool"], "status": "success" if r.get("available", True) else "unavailable", "data_mode": r.get("data_mode"), "data_mode_label": r.get("data_mode_label"), "result": r} for i, r in enumerate(results)],
        tools_called=[r["tool"] for r in results], data_mode="mixed" if results else "none",
        data_mode_label=" · ".join(dict.fromkeys(r["data_mode_label"] for r in results if r.get("data_mode_label") and r.get("available", True))),
        extra_data={**extra, "weak": None if parts else "unread"},
    ).to_dict()
