"""
UrbanSaarthi Multi-Agent API (Citizen AI & Authority AI)
-------------------------------------------------------
POST /api/v1/agent/citizen/chat    — Citizen AI Assistant (routes, pollution, traffic, incident reporting)
POST /api/v1/agent/authority/chat  — Authority AI Assistant (YOLO counts, triage, SUMO intervention simulation)
POST /api/v1/agent/incidents       — Submit a citizen incident report
GET  /api/v1/agent/incidents/{id}  — Check status of an incident report
GET  /api/v1/agent/authority/incidents — List incidents for operator triage
PATCH /api/v1/agent/authority/incidents/{id} — Update incident status
GET  /api/v1/agent/status          — System capability status
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Annotated, Any, Literal
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import CityAlert
from app.services.agents.citizen_agent import run_citizen_agent
from app.services.agents.authority_agent import run_authority_agent
from app.services.agents.base import get_llm_provider
from app.core.config import settings
from app.dependencies import authority_token_payload, authority_writes_open
from app.services.rate_limit import limit_requests

router = APIRouter(prefix="/agent", tags=["Traffic Intelligence Agents"])


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class CitizenChatRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=600)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    precise: bool = Field(default=True, description="False when the position is only the centre of the chosen city")
    dest_latitude: float | None = Field(default=None, ge=-90, le=90)
    dest_longitude: float | None = Field(default=None, ge=-180, le=180)
    preference: str = Field(default="balanced")
    language: Literal["en", "hi"] | None = None
    recent: list[Annotated[str, Field(max_length=600)]] = Field(default=[], max_length=4, description="The person's own last questions in this chat, so that \"bike or metro?\" still knows about the asthma. Not stored.")


class AuthorityChatRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=600)
    latitude: float = Field(default=28.6139, ge=-90, le=90)
    longitude: float = Field(default=77.2090, ge=-180, le=180)
    language: Literal["en", "hi"] | None = None
    recent: list[Annotated[str, Field(max_length=600)]] = Field(default=[], max_length=4)
    action_type: str | None = None
    action_payload: dict[str, Any] | None = None


class IncidentReportCreate(BaseModel):
    incident_type: Literal[
        "traffic_congestion", "accident", "waterlogging", "road_damage", "signal_failure", "other"
    ]
    location_name: str = Field(..., min_length=2, max_length=200)
    description: str = Field(..., min_length=5, max_length=1000)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    severity: Literal["low", "medium", "high", "critical"] = "medium"


class IncidentStatusUpdate(BaseModel):
    status: Literal["submitted", "reviewing", "verified", "resolved", "dismissed"]
    notes: str | None = None


# ---------------------------------------------------------------------------
# Dedicated Agent Endpoints
# ---------------------------------------------------------------------------

@router.post("/citizen/chat", dependencies=[Depends(limit_requests("agent-chat", 20, 60))])
def citizen_agent_chat(payload: CitizenChatRequest, db: Session = Depends(get_db)):
    """Run the Citizen AI Agent: route advisor, traffic, AQI, and incident tracking."""
    return run_citizen_agent(
        query=payload.query,
        db=db,
        latitude=payload.latitude,
        longitude=payload.longitude,
        dest_latitude=payload.dest_latitude,
        dest_longitude=payload.dest_longitude,
        preference=payload.preference,
        language=payload.language,
        recent=payload.recent,
        precise=payload.precise,
    )


@router.post("/authority/chat", dependencies=[Depends(limit_requests("agent-chat", 20, 60))])
def authority_agent_chat(payload: AuthorityChatRequest, request: Request, db: Session = Depends(get_db)):
    """Run the Authority AI Agent: YOLO counts, SUMO intervention simulation, incident triage."""
    if payload.action_type and not (authority_writes_open() or authority_token_payload(request)):
        raise HTTPException(status_code=401, detail="Sign in to the authority workspace to change incident records.")
    return run_authority_agent(
        query=payload.query,
        db=db,
        latitude=payload.latitude,
        longitude=payload.longitude,
        action_type=payload.action_type,
        action_payload=payload.action_payload,
        language=payload.language,
        recent=payload.recent,
    )


@router.post("/incidents", dependencies=[Depends(limit_requests("incidents", 6, 600))])
def submit_incident(payload: IncidentReportCreate, db: Session = Depends(get_db)):
    """Submit a citizen incident report with instant tracking ID."""
    ref_id = f"INC-{datetime.now(timezone.utc).year}-{uuid.uuid4().hex[:6].upper()}"
    alert = CityAlert(
        public_id=ref_id,
        title=f"{payload.incident_type.replace('_', ' ').capitalize()} near {payload.location_name}",
        description=payload.description,
        category="incident",
        severity=payload.severity,
        status="submitted",
        latitude=payload.latitude,
        longitude=payload.longitude,
        starts_at=datetime.now(timezone.utc),
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)
    return {
        "success": True,
        "reference_id": ref_id,
        "incident_type": payload.incident_type,
        "status": alert.status,
        "location": payload.location_name,
        "submitted_at": alert.starts_at.isoformat(),
        "message": f"Incident report logged successfully. Use reference ID {ref_id} to check status.",
    }


@router.get("/incidents/{report_id}")
def get_incident_status(report_id: str, db: Session = Depends(get_db)):
    """Look up status of an incident report by tracking ID."""
    alert = db.query(CityAlert).filter(CityAlert.public_id == report_id.upper()).first()
    if not alert:
        raise HTTPException(status_code=404, detail=f"Incident report '{report_id}' not found.")
    return {
        "reference_id": alert.public_id,
        "title": alert.title,
        "category": alert.category,
        "severity": alert.severity,
        "status": alert.status,
        "reported_at": alert.starts_at.isoformat(),
        "resolution_note": alert.resolution_note,
    }


@router.get("/authority/incidents")
def list_operator_incidents(
    status: str | None = None,
    limit: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """List incident reports for operator triage."""
    query = db.query(CityAlert).filter(CityAlert.category == "incident")
    if status:
        query = query.filter(CityAlert.status == status)
    alerts = query.order_by(CityAlert.starts_at.desc()).limit(limit).all()
    return [
        {
            "id": a.id,
            "reference_id": a.public_id,
            "title": a.title,
            "description": a.description,
            "severity": a.severity,
            "status": a.status,
            "latitude": a.latitude,
            "longitude": a.longitude,
            "reported_at": a.starts_at.isoformat(),
            "resolution_note": a.resolution_note,
        }
        for a in alerts
    ]


@router.patch("/authority/incidents/{report_id}")
def update_operator_incident(
    report_id: str,
    payload: IncidentStatusUpdate,
    db: Session = Depends(get_db),
):
    """Update review status of an incident report."""
    alert = db.query(CityAlert).filter(CityAlert.public_id == report_id.upper()).first()
    if not alert:
        raise HTTPException(status_code=404, detail=f"Incident report '{report_id}' not found.")
    alert.status = payload.status
    if payload.notes:
        alert.resolution_note = payload.notes
    db.commit()
    db.refresh(alert)
    return {
        "success": True,
        "reference_id": alert.public_id,
        "status": alert.status,
        "resolution_note": alert.resolution_note,
    }


@router.get("/status")
def agent_status():
    """What the two assistants can do on this server."""
    provider, _, model_name = get_llm_provider()
    return {
        "agent_name": "UrbanSaarthi assistants", "agent_version": "3.0.0",
        "cooperating_agents": [
            {"name": "Citizen assistant", "role": "citizen", "tools": ["get_route_options", "get_traffic_snapshot", "get_aqi_snapshot", "submit_incident_report", "get_incident_status"]},
            {"name": "Operator assistant", "role": "authority", "tools": ["list_incident_reports", "update_incident_status", "recommend_signal_strategy", "get_queue_forecast", "get_traffic_snapshot", "get_aqi_snapshot"]},
        ],
        "llm_engine": {"provider": provider, "model": model_name, "is_live_llm": provider != "fallback"},
        "live_traffic_connected": bool(settings.tomtom_api_key),
    }
