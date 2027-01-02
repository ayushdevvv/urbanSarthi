"""The lookups behind the UrbanSaarthi assistants.

One rule for everything in this file: return what a real source answered, or say that it is not
available. No random numbers, no invented roads, no results from the sample simulation dressed
up as a real city.
"""
from __future__ import annotations

import math
import re
from datetime import datetime, timezone
from typing import Any

import httpx

from app.services.cpcb_aqi import CATEGORIES, category_index, indian_aqi, sub_index

CITIES = [
    {"name": "Delhi NCR", "lat_range": (28.2, 28.9), "lon_range": (76.8, 77.7)},
    {"name": "Lucknow", "lat_range": (26.65, 27.05), "lon_range": (80.75, 81.15)},
    {"name": "Kanpur", "lat_range": (26.35, 26.58), "lon_range": (80.15, 80.5)},
    {"name": "Goa", "lat_range": (14.88, 15.82), "lon_range": (73.65, 74.35)},
    {"name": "Mumbai", "lat_range": (18.85, 19.35), "lon_range": (72.75, 73.15)},
    {"name": "Bengaluru", "lat_range": (12.75, 13.2), "lon_range": (77.4, 77.85)},
    {"name": "Jaipur", "lat_range": (26.75, 27.05), "lon_range": (75.65, 75.95)},
]
CITY_CENTRES = {"delhi": (28.6139, 77.2090), "new delhi": (28.6139, 77.2090), "lucknow": (26.8467, 80.9462), "kanpur": (26.4499, 80.3319), "goa": (15.4909, 73.8278), "mumbai": (19.0760, 72.8777), "bengaluru": (12.9716, 77.5946), "bangalore": (12.9716, 77.5946), "jaipur": (26.9124, 75.7873)}

# Short names a map search would get wrong ("CP", "ITO"), plus places used in demos.
# Everything else goes to the map search.
KNOWN_LANDMARKS = {
    "cp": (28.6315, 77.2167, "Connaught Place, New Delhi"),
    "connaught place": (28.6315, 77.2167, "Connaught Place, New Delhi"),
    "ito": (28.6287, 77.2411, "ITO, New Delhi"),
    "india gate": (28.6129, 77.2295, "India Gate, New Delhi"),
    "anand vihar": (28.6469, 77.3151, "Anand Vihar, Delhi"),
    "kashmere gate": (28.6667, 77.2289, "Kashmere Gate, Delhi"),
    "aiims": (28.5672, 77.2100, "AIIMS, New Delhi"),
    "hauz khas": (28.5494, 77.2001, "Hauz Khas, New Delhi"),
    "igi airport": (28.5562, 77.1000, "IGI Airport, Delhi"),
    "new delhi railway station": (28.6430, 77.2190, "New Delhi Railway Station"),
    "akshardham": (28.6127, 77.2773, "Akshardham, Delhi"),
    "hazratganj": (26.8506, 80.9462, "Hazratganj, Lucknow"),
    "charbagh": (26.8318, 80.9229, "Charbagh Railway Station, Lucknow"),
    "gomti nagar": (26.8568, 81.0017, "Gomti Nagar, Lucknow"),
    "alambagh": (26.8138, 80.9025, "Alambagh, Lucknow"),
    "aminabad": (26.8462, 80.9290, "Aminabad, Lucknow"),
    "indira nagar lucknow": (26.8876, 80.9964, "Indira Nagar, Lucknow"),
    "lucknow airport": (26.7606, 80.8893, "CCS International Airport, Lucknow"),
    "bara imambara": (26.8690, 80.9129, "Bara Imambara, Lucknow"),
    "panaji": (15.4909, 73.8278, "Panaji, Goa"),
    "panjim": (15.4909, 73.8278, "Panaji, Goa"),
    "margao": (15.2736, 73.9580, "Margao, Goa"),
    "calangute": (15.5439, 73.7553, "Calangute, Goa"),
    "vasco": (15.3982, 73.8113, "Vasco da Gama, Goa"),
}


LONG_NAMES = {"aktu": "Dr. A.P.J. Abdul Kalam Technical University, Lucknow", "iit bombay": "Indian Institute of Technology Bombay, Mumbai", "iitb": "Indian Institute of Technology Bombay, Mumbai"}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _resolve_city(lat: float, lon: float) -> dict[str, Any]:
    for city in CITIES:
        if city["lat_range"][0] <= lat <= city["lat_range"][1] and city["lon_range"][0] <= lon <= city["lon_range"][1]:
            return city
    return {"name": "your area"}


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    a = math.sin(math.radians(lat2 - lat1) / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


def find_place(text: str, near: tuple[float, float]) -> tuple[float, float, str] | None:
    """Turn a place name into coordinates: short list first, then the map search, nearest match wins."""
    name = re.sub(r"\s+", " ", re.sub(r"[?!.]+$", "", text.strip().lower())).strip(" ,.")
    name = re.sub(r"\b(right now|now|today|please|by (a |an |my )?(car|bike|cab|taxi|auto|scooter|motorbike|metro|bus|road|foot|walk)|avoiding.*|with .*|on foot|via .*)$", "", name).strip(" ,.")
    if not name:
        return None
    name = LONG_NAMES.get(name, name).lower()
    if name in KNOWN_LANDMARKS:
        return KNOWN_LANDMARKS[name]
    bare = re.sub(r",?\s*(new delhi|delhi|lucknow|goa)$", "", name)
    if bare in KNOWN_LANDMARKS and (bare == name or name.rsplit(" ", 1)[-1] in KNOWN_LANDMARKS[bare][2].lower()):
        return KNOWN_LANDMARKS[bare]
    if name in CITY_CENTRES:
        return (*CITY_CENTRES[name], name.title())
    from app.api.mobility import _nominatim, _photon
    city = _resolve_city(*near)["name"]
    names_a_city = any(re.search(rf"\b{re.escape(c)}\b", name) for c in CITY_CENTRES)
    queries = [name] if names_a_city or city == "your area" else [f"{name}, {'Delhi' if city == 'Delhi NCR' else city}", name]
    for query in queries:
        for search in (lambda q: _photon(q, 5, *near), lambda q: _nominatim(q, 5)):
            try:
                results = search(query)
            except (httpx.HTTPError, ValueError, TypeError, KeyError):
                continue
            if results:
                best = results[0] if names_a_city else min(results, key=lambda r: _haversine_km(near[0], near[1], r["latitude"], r["longitude"]))
                return best["latitude"], best["longitude"], ", ".join(best["label"].split(", ")[:3])
    return None


def _extract_origin_destination(query: str, lat: float, lon: float, dest_lat: float | None, dest_lon: float | None):
    """Read "from X to Y", "X to Y" or "to Y". Returns coordinates, names, and names we could not place."""
    if dest_lat is not None and dest_lon is not None:
        return lat, lon, dest_lat, dest_lon, None, None, []
    text = re.sub(r"\s+", " ", query.strip())
    match = re.search(r"\bfrom\s+(.+?)\s+to\s+(.+)$", text, re.IGNORECASE)
    origin_text, dest_text = (match.group(1), match.group(2)) if match else (None, None)
    if not match:
        match = re.search(r"\b(?:route|way|directions?|go|going|travel|reach|get|navigate|drive|walk|cycle)\b.*?\bto\s+(.+)$", text, re.IGNORECASE)
        dest_text = match.group(1) if match else None
        if not dest_text:
            match = re.fullmatch(r"([\w .,'-]{2,60}?)\s+to\s+([\w .,'-]{2,60}?)[?.!]*", text, re.IGNORECASE)
            if match and not re.search(r"[.]\s|\b(is|are|am|was|has|have|can|could|should|will|would|do|does|i|you|he|she|they|it|what|when|why|how|want|need|safe|best|time|take|compare|which)\b", match.group(1), re.IGNORECASE):
                origin_text, dest_text = match.group(1), match.group(2)
    unknown, origin_name, dest_name = [], None, None
    if origin_text and origin_text.strip().lower() not in {"here", "my location", "me", "current location"}:
        place = find_place(origin_text, (lat, lon))
        if place:
            lat, lon, origin_name = place
        else:
            unknown.append(origin_text.strip())
    if dest_text:
        place = find_place(dest_text, (lat, lon))
        if place:
            dest_lat, dest_lon, dest_name = place
        else:
            unknown.append(dest_text.strip(" ?.!"))
    return lat, lon, dest_lat, dest_lon, origin_name, dest_name, unknown


def _congestion_label(score: float) -> str:
    return "Low" if score < 30 else "Moderate" if score < 55 else "High" if score < 75 else "Severe"


def get_traffic_snapshot(latitude: float, longitude: float) -> dict[str, Any]:
    """Current speeds on named roads nearby, from TomTom. Unavailable when TomTom gives nothing."""
    base = {"tool": "get_traffic_snapshot", "city": _resolve_city(latitude, longitude)["name"], "latitude": latitude, "longitude": longitude, "generated_at": _utc_now()}
    from concurrent.futures import ThreadPoolExecutor
    from app.api.traffic import _osm_road_candidates, _tomtom_road_flow
    from app.core.config import settings
    if not settings.tomtom_api_key:
        return {**base, "available": False, "data_mode": "unavailable", "data_mode_label": "Live traffic not connected", "summary": {}, "roads": [], "note": "No live traffic provider is connected on this server."}
    candidates = _osm_road_candidates(latitude, longitude, 2500)[:8]
    with ThreadPoolExecutor(max_workers=8) as pool:
        roads = [road for road in pool.map(_tomtom_road_flow, candidates) if road]
    if not roads:
        return {**base, "available": False, "data_mode": "unavailable", "data_mode_label": "Live traffic did not answer", "summary": {}, "roads": [], "note": "The live traffic service returned no readings for this area just now."}
    roads.sort(key=lambda road: -road["congestion_percent"])
    mean = round(sum(road["congestion_percent"] for road in roads) / len(roads), 1)
    return {
        **base, "available": True, "data_mode": "live", "data_mode_label": "Live speeds · TomTom",
        "summary": {"mean_congestion_score": mean, "congestion_level": _congestion_label(mean), "roads_checked": len(roads), "heavy_roads_now": sum(road["status"] in ("Heavy", "Closed") for road in roads)},
        "roads": [{"road": road["road_name"], "speed_kmph": round(road["current_speed_kmph"]), "usual_kmph": round(road["free_flow_speed_kmph"]), "status": road["status"]} for road in roads],
        "note": "Speed now compared with the speed when the road is empty.",
    }


def get_aqi_snapshot(latitude: float, longitude: float) -> dict[str, Any]:
    """Indian AQI for this place from the Copernicus (CAMS) model through Open-Meteo."""
    base = {"tool": "get_aqi_snapshot", "latitude": latitude, "longitude": longitude, "generated_at": _utc_now()}
    try:
        response = httpx.get("https://air-quality-api.open-meteo.com/v1/air-quality", params={
            "latitude": latitude, "longitude": longitude, "timezone": "Asia/Kolkata", "past_hours": 24, "forecast_hours": 7,
            "current": "pm2_5,pm10", "hourly": "pm2_5,pm10,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide",
        }, headers={"User-Agent": "UrbanSaarthi/1.0"}, timeout=7.0)
        response.raise_for_status()
        payload = response.json()
        hourly, current = payload.get("hourly") or {}, payload.get("current") or {}
        names = {"pm25": "pm2_5", "pm10": "pm10", "no2": "nitrogen_dioxide", "so2": "sulphur_dioxide", "o3": "ozone", "co": "carbon_monoxide"}
        series = {key: hourly.get(field) or [] for key, field in names.items()}
        now = indian_aqi({key: values[:24] for key, values in series.items()})
        later = indian_aqi({key: values[6:30] for key, values in series.items()})
        if not now:
            raise ValueError("not enough pollutants returned")
    except (httpx.HTTPError, ValueError, TypeError, KeyError):
        return {**base, "available": False, "data_mode": "unavailable", "data_mode_label": "Air quality did not answer", "current": {}, "health_advice": None, "note": "The air quality service did not answer."}
    return {
        **base, "available": True, "data_mode": "live", "data_mode_label": "Air quality · Copernicus CAMS model",
        "current": {"aqi": now["aqi"], "category": now["category"], "pm25_ug_m3": current.get("pm2_5"), "pm10_ug_m3": current.get("pm10"), "dominant_pollutant": now["main_pollutant"]},
        "in_6_hours": {"aqi": later["aqi"], "category": later["category"]} if later else None,
        "health_advice": now["advice"], "note": "Indian (CPCB) AQI worked out from a satellite-based model, not a street sensor.",
    }


def get_air_outlook(latitude: float, longitude: float, when: dict[str, Any] | None) -> dict[str, Any]:
    """Expected Indian AQI for a stretch of hours, such as tomorrow morning. `when` comes from asked_time()."""
    base = {"tool": "get_air_outlook", "latitude": latitude, "longitude": longitude, "generated_at": _utc_now()}
    try:
        response = httpx.get("https://air-quality-api.open-meteo.com/v1/air-quality", params={
            "latitude": latitude, "longitude": longitude, "timezone": "Asia/Kolkata", "past_hours": 24, "forecast_hours": 72,
            "hourly": "pm2_5,pm10,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide",
        }, headers={"User-Agent": "UrbanSaarthi/1.0"}, timeout=7.0)
        response.raise_for_status()
        hourly = response.json().get("hourly") or {}
        times = [datetime.fromisoformat(value) for value in hourly["time"]]
        if when:
            hours = [i for i, time in enumerate(times) if time.date() == when["date"] and when["first"] <= time.hour <= when["last"] and i >= 24]
        else:
            hours = [24, 25, 26]
        names = {"pm25": "pm2_5", "pm10": "pm10", "no2": "nitrogen_dioxide", "so2": "sulphur_dioxide", "o3": "ozone", "co": "carbon_monoxide"}
        # CPCB's index is a 24-hour average, so take the 24 hours that end with this stretch.
        aqi = indian_aqi({key: (hourly.get(field) or [])[max(0, hours[-1] - 23):hours[-1] + 1] for key, field in names.items()})
        dust = {i: float(hourly["pm2_5"][i]) for i in hours if hourly["pm2_5"][i] is not None}
        if not aqi or not dust:
            raise ValueError("no forecast for those hours")
    except (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError):
        return {**base, "available": False, "data_mode": "unavailable", "data_mode_label": "Air quality did not answer"}
    daily, hour_band = CATEGORIES.index(aqi["category"]), category_index(sub_index("PM2.5", sum(dust.values()) / len(dust)))
    return {
        **base, "available": True, "data_mode": "live", "data_mode_label": "Air quality · Copernicus CAMS model", "aqi": aqi["aqi"], "category": aqi["category"],
        "main_pollutant": aqi["main_pollutant"], "pm25_ug_m3": round(sum(dust.values()) / len(dust)), "date": times[hours[0]].date().isoformat(),
        "advice_band": max(daily, hour_band), "worse_than_day": hour_band > daily, "cleanest_hour": times[min(dust, key=dust.get)].hour if len(dust) > 1 else None,
    }


def analyze_routes(origin_lat: float, origin_lon: float, dest_lat: float, dest_lon: float, traffic_data: dict | None = None, aqi_data: dict | None = None, mode: str = "driving", vehicle: str = "car") -> dict[str, Any]:
    """Real road routes from the routing service, in the order it ranked them by time."""
    from app.services.routing import _network_routes
    from app.services.trip_costs import trip_co2, trip_duration
    found = _network_routes(mode, (origin_lat, origin_lon), (dest_lat, dest_lon), "fastest") or []
    base = {"tool": "analyze_routes", "origin": {"latitude": origin_lat, "longitude": origin_lon}, "destination": {"latitude": dest_lat, "longitude": dest_lon}, "generated_at": _utc_now()}
    if not found:
        return {**base, "available": False, "data_mode": "unavailable", "data_mode_label": "Routing did not answer", "routes": [], "straight_line_km": round(_haversine_km(origin_lat, origin_lon, dest_lat, dest_lon), 1), "note": "The routing service did not answer, so no route is shown."}
    if mode == "driving":
        found = [{**route, "duration_seconds": trip_duration(vehicle, route["distance_meters"], route["duration_seconds"])} for route in found]
        found = [{**route, "estimated_co2_grams": trip_co2(vehicle, route["distance_meters"], route["duration_seconds"])} for route in found]
    routes = [{
        "id": f"route_{i + 1}", "name": "Fastest route" if i == 0 else f"Alternative {i}", "recommended": i == 0, "mode": mode,
        "distance_km": round(route["distance_meters"] / 1000, 1), "estimated_duration_min": max(1, round(route["duration_seconds"] / 60)),
        "co2_estimate_g": route.get("estimated_co2_grams"), "geometry": route.get("geometry"), "provider": route.get("provider"),
    } for i, route in enumerate(sorted(found, key=lambda r: r["duration_seconds"])[:3])]
    return {**base, "available": True, "data_mode": "live", "data_mode_label": "Routes · OpenStreetMap", "routes": routes, "note": "Times are for normal road speeds and do not include live traffic."}


def recommend_signal_strategy(traffic_data: dict | None = None, latitude: float = 28.6139, longitude: float = 77.2090) -> dict[str, Any]:
    """The preset plans that did best in the measured SUMO comparison."""
    from app.services.signal_comparison import comparison_summaries, load_comparisons
    plans = sorted(comparison_summaries(), key=lambda plan: plan["change_percent"]["avg_wait_s"])
    brief = lambda plan: {"name": plan["name"], "traffic": plan["demand_label"], "cycle_seconds": plan["cycle_seconds"], "wait_change_percent": plan["change_percent"]["avg_wait_s"], "queue_change_percent": plan["change_percent"]["avg_queue"], "co2_change_percent": plan["change_percent"]["co2_kg"]}
    return {
        "tool": "recommend_signal_strategy", "available": True, "data_mode": "simulation", "data_mode_label": "Measured in SUMO on a sample road grid",
        "best": brief(plans[0]), "better_than_fixed": [brief(p) for p in plans if p["change_percent"]["avg_wait_s"] < -1], "worse_than_fixed": [brief(p) for p in plans if p["change_percent"]["avg_wait_s"] > 1],
        "runs_per_plan": load_comparisons()["runs_per_arm"], "note": "Results are for a simulated 4 by 4 grid, not a real junction.", "generated_at": _utc_now(),
    }
