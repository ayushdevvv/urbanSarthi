"""OpenStreetMap lookups shared by the traffic and nearby-places endpoints.

Public Overpass servers are often slow or busy. Asking them one after another used to take
longer than the browser was willing to wait, so every citizen saw "Connection attempt timed
out". Here all servers are asked at the same time, the first useful answer wins, and answers
are remembered because roads and shops do not move during the day.
"""
from __future__ import annotations

import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED

import httpx

OVERPASS_SERVERS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)
OSRM_NEAREST = "https://router.project-osrm.org/nearest/v1/driving"
USER_AGENT = {"User-Agent": "UrbanSaarthi/1.0 (student mobility project)"}
CACHE_SECONDS = 24 * 3600
CACHE_LIMIT = 400

_cache: dict[str, tuple[float, list[dict]]] = {}
_lock = threading.Lock()
_pool = ThreadPoolExecutor(max_workers=12, thread_name_prefix="osm")


def _remember(key: str, value: list[dict]) -> None:
    with _lock:
        if len(_cache) >= CACHE_LIMIT:
            _cache.pop(min(_cache, key=lambda item: _cache[item][0]), None)
        _cache[key] = (time.time(), value)


def _recall(key: str) -> list[dict] | None:
    with _lock:
        hit = _cache.get(key)
    return hit[1] if hit and time.time() - hit[0] < CACHE_SECONDS else None


def _ask(server: str, query: str, timeout: float) -> list[dict]:
    response = httpx.post(server, data={"data": query}, headers=USER_AGENT, timeout=timeout)
    response.raise_for_status()
    return response.json().get("elements") or []


def overpass_elements(query: str, cache_key: str, budget_seconds: float = 9.0) -> list[dict]:
    """Return the first non-empty answer from any Overpass server, or [] within the budget."""
    cached = _recall(cache_key)
    if cached is not None:
        return cached
    deadline = time.monotonic() + budget_seconds
    pending = {_pool.submit(_ask, server, query, budget_seconds) for server in OVERPASS_SERVERS}
    while pending:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        done, pending = wait(pending, timeout=remaining, return_when=FIRST_COMPLETED)
        for future in done:
            try:
                elements = future.result()
            except (httpx.HTTPError, ValueError, TypeError):
                continue
            if elements:
                _remember(cache_key, elements)
                return elements
    return []


def area_key(prefix: str, latitude: float, longitude: float, radius_m: int) -> str:
    """Round to about 100 m so neighbours share one cached answer."""
    return f"{prefix}:{latitude:.3f}:{longitude:.3f}:{radius_m}"


def nearest_named_roads(latitude: float, longitude: float, radius_m: int, budget_seconds: float = 5.0) -> list[dict]:
    """Backup when Overpass is down: ask the OSRM router which named roads are around this point."""
    key = area_key("osrm-roads", latitude, longitude, radius_m)
    cached = _recall(key)
    if cached is not None:
        return cached
    cos_lat = max(0.2, math.cos(math.radians(latitude)))
    points = [(latitude, longitude)]
    for ring in (0.22, 0.5):
        for step in range(6):
            angle = math.radians(60 * step + (30 if ring > 0.3 else 0))
            points.append((latitude + ring * radius_m * math.sin(angle) / 111_000,
                           longitude + ring * radius_m * math.cos(angle) / (111_000 * cos_lat)))

    def ask(point: tuple[float, float]) -> list[dict]:
        try:
            response = httpx.get(f"{OSRM_NEAREST}/{point[1]:.6f},{point[0]:.6f}", params={"number": 3}, headers=USER_AGENT, timeout=budget_seconds)
            response.raise_for_status()
            return response.json().get("waypoints") or []
        except (httpx.HTTPError, ValueError):
            return []

    futures = [_pool.submit(ask, point) for point in points]
    done, _ = wait(futures, timeout=budget_seconds)
    roads: dict[str, dict] = {}
    for future in done:
        for waypoint in future.result():
            name, location = str(waypoint.get("name") or "").strip(), waypoint.get("location") or []
            if name and len(location) == 2:
                roads.setdefault(name.casefold(), {"name": name, "latitude": float(location[1]), "longitude": float(location[0])})
    result = list(roads.values())
    if result:
        _remember(key, result)
    return result
