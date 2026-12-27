from datetime import datetime, timezone
import uuid
import httpx
from fastapi import Query
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.db import get_db
from app.dependencies import get_current_user, get_optional_user
from app.models import RouteOption, Trip, User
from app.schemas import RoutePlanIn, RoutePlanOut, TripOut, TripSaveIn
from app.services.common import audit
from app.services.osm_lookup import area_key, overpass_elements
from app.services.rate_limit import limit_requests
from app.services.routing import _route_co2_estimate, build_routes

router = APIRouter(tags=["Citizen mobility"])


@router.post("/routing/plan", response_model=RoutePlanOut)
def plan_route(payload: RoutePlanIn, db: Session = Depends(get_db), user: User | None = Depends(get_optional_user)):
    result = build_routes(db, payload, user.id if user and payload.save_trip else None)
    return result


def _photon(q: str, limit: int, latitude: float | None = None, longitude: float | None = None) -> list[dict]:
    params: dict = {"q": q, "limit": limit, "lang": "en", "bbox": "68.0,6.5,97.5,35.7"}
    if latitude is not None and longitude is not None:
        params.update(lat=latitude, lon=longitude)
    response = httpx.get("https://photon.komoot.io/api/", params=params, headers={"User-Agent": "UrbanSaarthi/1.0 (location search)"}, timeout=5.0)
    response.raise_for_status()
    results = []
    for feature in response.json().get("features") or []:
        props, point = feature.get("properties") or {}, (feature.get("geometry") or {}).get("coordinates") or []
        if len(point) < 2 or props.get("countrycode", "IN") != "IN":
            continue
        parts = [props.get("name") or props.get("street"), props.get("district") or props.get("locality"), props.get("city") or props.get("county"), props.get("state")]
        label = ", ".join(dict.fromkeys(part for part in parts if part))
        if label:
            results.append({"label": label, "latitude": float(point[1]), "longitude": float(point[0]), "type": props.get("osm_value"), "category": props.get("osm_key"), "place_id": props.get("osm_id")})
    return results


def _nominatim(q: str, limit: int) -> list[dict]:
    response = httpx.get("https://nominatim.openstreetmap.org/search", params={"q": q, "format": "jsonv2", "addressdetails": 1, "limit": limit, "countrycodes": "in"}, headers={"User-Agent": "UrbanSaarthi/1.0 (location search)"}, timeout=6.0)
    response.raise_for_status()
    return [{"label": item.get("display_name", q), "latitude": float(item["lat"]), "longitude": float(item["lon"]), "type": item.get("type"), "category": item.get("category"), "place_id": item.get("place_id")} for item in response.json() if item.get("lat") and item.get("lon")]


@router.get("/routing/geocode")
def geocode_location(q: str = Query(min_length=2, max_length=180), limit: int = Query(default=5, ge=1, le=8)):
    """Search for a place in India: OpenStreetMap's own geocoder first, Photon if that one is busy."""
    failures = 0
    for name, search in (("OpenStreetMap Nominatim", _nominatim), ("Photon / OpenStreetMap", _photon)):
        try:
            results = search(q, limit)
            if results:
                return {"results": results, "provider": name}
        except (httpx.HTTPError, ValueError, TypeError, KeyError):
            failures += 1
    if failures == 2:
        raise HTTPException(status_code=503, detail="Place search is not answering right now. Try again in a minute, or enter coordinates.")
    return {"results": [], "provider": "OpenStreetMap"}


@router.get("/routing/suggest")
def suggest_locations(q: str = Query(min_length=2, max_length=180), limit: int = Query(default=6, ge=1, le=8), latitude: float | None = Query(default=None, ge=-90, le=90), longitude: float | None = Query(default=None, ge=-180, le=180)):
    """Type-ahead place names. Photon is built for this; Nominatim's rules forbid it."""
    try:
        return {"results": _photon(q, limit, latitude, longitude), "provider": "Photon / OpenStreetMap"}
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=503, detail="Suggestions are not available right now.") from exc


@router.get("/routing/reverse-geocode")
def reverse_geocode(latitude: float = Query(ge=-90, le=90), longitude: float = Query(ge=-180, le=180)):
    try:
        response = httpx.get("https://nominatim.openstreetmap.org/reverse", params={"lat": latitude, "lon": longitude, "format": "jsonv2", "zoom": 16}, headers={"User-Agent": "UrbanSaarthi/1.0 (location search)"}, timeout=8.0)
        response.raise_for_status()
        item = response.json()
        address = item.get("address") or {}
        label = address.get("amenity") or address.get("road") or address.get("suburb") or address.get("city_district") or address.get("city") or address.get("town") or address.get("village") or item.get("display_name") or f"{latitude:.5f}, {longitude:.5f}"
        return {"label": label, "display_name": item.get("display_name", label), "latitude": latitude, "longitude": longitude, "address": address}
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=503, detail="Location name lookup is temporarily unavailable.") from exc


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    from math import asin, cos, radians, sin, sqrt
    dlat, dlon = radians(lat2-lat1), radians(lon2-lon1)
    a = sin(dlat/2)**2 + cos(radians(lat1))*cos(radians(lat2))*sin(dlon/2)**2
    return 6371 * 2 * asin(sqrt(min(1, a)))


@router.get("/routing/nearby-places")
def nearby_places(latitude: float = Query(ge=-90, le=90), longitude: float = Query(ge=-180, le=180), radius_m: int = Query(default=2500, ge=250, le=10000), kind: str = Query(default="all", pattern="^(all|food|health|sights|essentials)$", max_length=20)):
    """Find real mapped places around the selected location."""
    tag_filters = {
        "all": '["amenity"~"restaurant|cafe|hospital|pharmacy|fuel|toilets|bank|atm|police|marketplace"]',
        "food": '["amenity"~"restaurant|cafe|fast_food"]',
        "health": '["amenity"~"hospital|clinic|pharmacy"]',
        "sights": '["tourism"~"attraction|museum|viewpoint|monument"]',
        "essentials": '["amenity"~"fuel|toilets|bank|atm|police|marketplace"]',
    }
    filter_text = tag_filters[kind]
    query = f"[out:json][timeout:9];(node(around:{radius_m},{latitude},{longitude}){filter_text};way(around:{radius_m},{latitude},{longitude}){filter_text};);out center tags 120;"
    items = []
    for element in overpass_elements(query, area_key(f"places-{kind}", latitude, longitude, radius_m), budget_seconds=10.0):
        tags = element.get("tags") or {}
        center = element.get("center") or {}
        lat, lon = element.get("lat", center.get("lat")), element.get("lon", center.get("lon"))
        name = tags.get("name") or tags.get("brand") or tags.get("operator")
        category = str(tags.get("amenity") or tags.get("tourism") or "place").replace("_", " ")
        if lat is None or lon is None:
            continue
        if not name:
            # A pharmacy with no name helps nobody; a public toilet or ATM still does.
            if category not in {"toilets", "atm", "fuel", "police"}:
                continue
            name = {"toilets": "Public toilet", "atm": "ATM", "fuel": "Fuel station", "police": "Police post"}[category]
        items.append({"id": f"osm-{element.get('type')}-{element.get('id')}", "name": name, "category": category, "latitude": float(lat), "longitude": float(lon), "operator": tags.get("operator"), "opening_hours": tags.get("opening_hours"), "distance_meters": round(_haversine_km(latitude, longitude, float(lat), float(lon)) * 1000), "source": "OpenStreetMap"})
    items.sort(key=lambda item: item["distance_meters"])
    answer = {"places": items[:60], "count": len(items[:60]), "radius_m": radius_m, "provider": "OpenStreetMap", "generated_at": datetime.now(timezone.utc).isoformat()}
    if not items:
        answer["message"] = "No mapped places came back for this area. The map service may be busy, so try again in a minute."
    return answer


@router.get("/trips", response_model=list[TripOut])
def my_trips(db: Session = Depends(get_db), user: User = Depends(get_current_user), limit: int = 50, offset: int = 0):
    limit = max(1, min(limit, 100))
    return list(db.scalars(select(Trip).where(Trip.user_id == user.id).order_by(Trip.created_at.desc()).offset(offset).limit(limit)))


@router.post("/trips", response_model=TripOut, status_code=201, dependencies=[Depends(limit_requests("save-trip", 30, 600))])
def save_trip(payload: TripSaveIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Save one chosen route. Saving the same planned journey again updates it instead of adding a copy."""
    trip = db.scalar(select(Trip).where(
        Trip.user_id == user.id, Trip.status == "planned",
        Trip.origin_label == payload.origin_label, Trip.destination_label == payload.destination_label,
    ).order_by(Trip.id.desc()))
    if trip is None:
        trip = Trip(public_id=str(uuid.uuid4()), user_id=user.id, status="planned", origin_label=payload.origin_label, destination_label=payload.destination_label)
        db.add(trip)
    for field in ("origin_latitude", "origin_longitude", "destination_latitude", "destination_longitude", "preference", "distance_meters", "duration_seconds"):
        setattr(trip, field, getattr(payload, field))
    metrics = {"mode": payload.mode, "route_label": payload.route_label, "estimated_co2_grams": payload.estimated_co2_grams, "estimated_aqi": payload.estimated_aqi, "provider": payload.provider}
    # The saving compares walking or cycling with the same distance by petrol car.
    if payload.mode in {"walking", "cycling"}:
        metrics["co2_saved_vs_car_grams"] = _route_co2_estimate(payload.distance_meters, "driving")
    trip.actual_metrics = metrics
    db.commit()
    db.refresh(trip)
    return trip


@router.delete("/trips/{trip_id}", status_code=204)
def delete_trip(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    db.query(RouteOption).filter(RouteOption.trip_id == trip.id).delete()
    db.delete(trip)
    db.commit()


@router.get("/trips/{trip_id}", response_model=TripOut)
def trip_detail(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    return trip


@router.get("/trips/{trip_id}/routes")
def trip_routes(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    return list(db.scalars(select(RouteOption).where(RouteOption.trip_id == trip_id).order_by(RouteOption.id)))


@router.post("/trips/{trip_id}/select-route", response_model=TripOut)
def select_route(trip_id: int, route_option_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    option = db.scalar(select(RouteOption).where(RouteOption.id == route_option_id, RouteOption.trip_id == trip.id))
    if not option:
        raise HTTPException(status_code=404, detail="Route option does not belong to this trip")
    trip.selected_route_id = option.id
    trip.distance_meters = option.distance_meters
    trip.duration_seconds = option.duration_seconds
    audit(db, user.id, "trip.route_selected", "trip", str(trip.id), {"route_option_id": option.id}, request.client.host if request.client else None)
    db.commit()
    db.refresh(trip)
    return trip


@router.post("/trips/{trip_id}/start", response_model=TripOut)
def start_trip(trip_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    if trip.status == "completed" or trip.status == "cancelled":
        raise HTTPException(status_code=409, detail=f"Cannot start a {trip.status} trip")
    trip.status = "in_progress"
    trip.started_at = datetime.now(timezone.utc)
    audit(db, user.id, "trip.started", "trip", str(trip.id), {}, request.client.host if request.client else None)
    db.commit()
    db.refresh(trip)
    return trip


@router.post("/trips/{trip_id}/complete", response_model=TripOut)
def complete_trip(trip_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    if trip.status not in {"planned", "in_progress"}:
        raise HTTPException(status_code=409, detail=f"Cannot complete a {trip.status} trip")
    trip.status = "completed"
    trip.completed_at = datetime.now(timezone.utc)
    audit(db, user.id, "trip.completed", "trip", str(trip.id), {}, request.client.host if request.client else None)
    db.commit()
    db.refresh(trip)
    return trip


@router.post("/trips/{trip_id}/cancel", response_model=TripOut)
def cancel_trip(trip_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    trip = db.scalar(select(Trip).where(Trip.id == trip_id, Trip.user_id == user.id))
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    if trip.status == "completed":
        raise HTTPException(status_code=409, detail="Completed trip cannot be cancelled")
    trip.status = "cancelled"
    audit(db, user.id, "trip.cancelled", "trip", str(trip.id), {}, request.client.host if request.client else None)
    db.commit()
    db.refresh(trip)
    return trip
