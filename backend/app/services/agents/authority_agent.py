"""Operator assistant: citizen reports, measured signal-plan results, traffic and air."""
from __future__ import annotations

import re
from typing import Any

from sqlalchemy.orm import Session

from app.models import CityAlert
from app.services.agent_engine import _resolve_city, get_aqi_snapshot, get_traffic_snapshot, recommend_signal_strategy
from app.services.signal_comparison import comparison_summaries
from app.services.agents.base import AgentExecutionResult, call_llm_synthesis, get_llm_provider

HELP = (
    "Ask me about:\n\n• **Reports** – “which citizen reports need attention?”\n• **Signal plans** – “which plan works best?” or “what does the evening plan do?”\n"
    "• **Forecast** – “how good is the queue forecast?”\n• **Traffic or air** – “traffic now”, “air quality now”"
)


def _words(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def _plan_named_in(question: str) -> dict | None:
    """The plan a question names: the full name first ("off-peak" and "off peak" are the same), then its first word."""
    asked, plans = f" {_words(question)} ", comparison_summaries()
    whole = next((plan for plan in plans if f" {_words(plan['name'])} " in asked), None)
    return whole or next((plan for plan in plans if f" {_words(plan['name']).split()[0]} " in asked), None)


def _signed(value: float) -> str:
    return f"{value:+.0f}%".replace("-", "−") if abs(value) >= 1 else "no real change"


def run_authority_agent(query: str, db: Session | None = None, latitude: float = 28.6139, longitude: float = 77.2090, action_type: str | None = None, action_payload: dict[str, Any] | None = None) -> dict[str, Any]:
    q = query.strip()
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
        wants_reports = has(r"\b(incidents?|reports?|triage|complaints?|potholes?|accidents?|attention)\b")
        wants_signals = has(r"\b(signals?|plans?|timing|phases?|cycle|green|priority|simulat\w*|scenario|intervention|what.?if)\b")
        wants_forecast = has(r"\b(forecast|predict\w*|model|accura\w*|xgboost)\b")
        wants_traffic, wants_air = has(r"\b(traffic|congest\w*|jams?|hotspots?|speeds?|bottlenecks?)\b"), has(r"\b(aqi|air|pollut\w*|emissions?|pm\s*2\.?5)\b")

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
            named = _plan_named_in(q)
            if named:
                change = named["change_percent"]
                extra["simulation"] = {"plan": named["name"], "wait_change_percent": change["avg_wait_s"], "queue_change_percent": change["avg_queue"], "co2_change_percent": change["co2_kg"], "source": "SUMO, 5 runs, sample grid"}
                parts.append(f"**{named['name']}** against fixed 42/42 timing, {named['demand_label'].lower()}:\n• Average wait {_signed(change['avg_wait_s'])} ({named['baseline']['avg_wait_s']:.0f} s → {named['plan']['avg_wait_s']:.0f} s)\n• Queue {_signed(change['avg_queue'])}\n• CO₂ {_signed(change['co2_kg'])}\n\nMeasured in SUMO on a sample road grid, not a real junction.")
            else:
                best, worse = strategy["best"], strategy["worse_than_fixed"]
                parts.append(f"**{best['name']}** did best: average wait {_signed(best['wait_change_percent'])} and queue {_signed(best['queue_change_percent'])} against fixed 42/42 timing, in {best['traffic'].lower()}.\n\n{len(worse)} of the 12 plans made waiting worse, so pick a plan that matches the traffic. Measured in SUMO on a sample road grid.")
            results.append({k: v for k, v in strategy.items()})
            results[-1]["simulation"] = extra["simulation"]

        if wants_forecast:
            from app.services.traffic_simulation import get_simulation_snapshot
            snap = get_simulation_snapshot()
            results.append({"tool": "get_queue_forecast", "available": True, **{k: v for k, v in snap.items() if k != "roads"}})
            m = snap["model_metrics"]
            parts.append(f"**Queue forecast check** (simulated grid): {snap['queue_now']} vehicles queued now, forecast {snap['predicted_queue_30min']} in 30 minutes, and the simulation then showed {snap['recorded_queue_30min']}.\nAcross 8 unseen runs it names the right jam level on {m['level_accuracy_percent']}% of roads.")

        if wants_traffic:
            traffic = get_traffic_snapshot(latitude, longitude)
            results.append(traffic)
            parts.append(f"**Traffic now, {traffic['city']}: {traffic['summary']['congestion_level'].lower()}**\n" + "\n".join(f"• {r['road']}: {r['status'].lower()}, {r['speed_kmph']} km/h (usually {r['usual_kmph']})" for r in traffic["roads"][:4]) if traffic["available"] else f"No live traffic to show. {traffic['note']}")
        if wants_air:
            air = get_aqi_snapshot(latitude, longitude)
            results.append(air)
            parts.append(f"**Air now, {_resolve_city(latitude, longitude)['name']}: AQI {air['current']['aqi']} ({air['current']['category']})**, mostly {air['current']['dominant_pollutant']}." if air["available"] else air["note"])

    provider, _, model = get_llm_provider()
    written = call_llm_synthesis(
        "You are the UrbanSaarthi operations assistant for city traffic staff. Answer in at most 5 short sentences of simple English. Use only the numbers in the tool results. "
        "Always say when a result comes from the simulated sample grid.", q, results) if results and not action_type else None
    return AgentExecutionResult(
        agent_role="authority", query=query, response_text=written or "\n\n".join(parts) or HELP,
        steps=[{"step": i + 1, "tool": r["tool"], "status": "success" if r.get("available", True) else "unavailable", "data_mode": r.get("data_mode"), "data_mode_label": r.get("data_mode_label"), "result": r} for i, r in enumerate(results)],
        tools_called=[r["tool"] for r in results], data_mode="mixed" if results else "none",
        data_mode_label=" · ".join(dict.fromkeys(r["data_mode_label"] for r in results if r.get("data_mode_label") and r.get("available", True))),
        llm_mode="llm" if written else "rule_based_fallback", llm_model=model if written and provider != "fallback" else None, extra_data=extra,
    ).to_dict()
