"""Extra route options must be real ways round, not the same road plus a dead end."""
import json
from pathlib import Path

from app.services import routing

SAVED = json.loads((Path(__file__).parents[2] / "frontend" / "test-routes.json").read_text())


def _record(name):
    item = SAVED[name]
    return {"distance_meters": item["length"] * 1000, "duration_seconds": item["time"], "name": name,
            "geometry": {"type": "LineString", "coordinates": routing._decode_polyline6(item["shape"])}}


def test_dead_end_is_measured():
    assert routing._doubled_back_m(_record("spur")) > 200
    assert all(routing._doubled_back_m(_record(name)) == 0 for name in ("best", "round1", "round2"))


def test_options_skip_dead_ends(monkeypatch):
    def valhalla(mode, origin, dest, *, exclude_locations=None, via=None, **_):
        if exclude_locations:
            return [_record("round1"), _record("round2")]
        return [_record("spur" if via else "best")]
    monkeypatch.setattr(routing, "_valhalla_routes", valhalla)
    monkeypatch.setattr(routing, "_osrm_routes", lambda *_: [])
    names = [route["name"] for route in routing._network_routes("driving", (26.83242, 80.9231122), (26.8475285, 80.9432003), "fastest")]
    assert names[0] == "best" and len(names) >= 2 and "spur" not in names
