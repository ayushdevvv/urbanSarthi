"""The assistants must use real lookups or say that something is unavailable. They never invent."""
import pytest

from app.api import mobility, traffic
from app.services import agent_engine, routing
from app.services.agents import citizen_agent


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    def refuse(*args, **kwargs):
        raise agent_engine.httpx.ConnectError("offline")
    monkeypatch.setattr(agent_engine.httpx, "get", refuse)
    monkeypatch.setattr(mobility, "_photon", refuse)
    monkeypatch.setattr(mobility, "_nominatim", refuse)
    monkeypatch.setattr(traffic, "_osm_road_candidates", lambda *a: [])
    monkeypatch.setattr(routing, "_network_routes", lambda *a, **k: [])


def ask(client, query, **extra):
    response = client.post("/api/v1/agent/citizen/chat", json={"query": query, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def test_no_numbers_are_invented_when_services_are_down(client):
    answer = ask(client, "How is the air and traffic?", latitude=26.85, longitude=80.95)
    assert "can't" in answer["response"]
    assert not any(ch.isdigit() for ch in answer["response"])
    assert answer["data_mode"] == "unavailable"


def test_route_uses_the_routing_service_only(client, monkeypatch):
    route = {"distance_meters": 5200.0, "duration_seconds": 900, "estimated_co2_grams": 776.0, "geometry": {"type": "LineString", "coordinates": [[80.92, 26.83], [80.94, 26.85]]}, "provider": "test router"}
    monkeypatch.setattr(routing, "_network_routes", lambda *a, **k: [route])
    answer = ask(client, "from Charbagh to Hazratganj")
    assert "5.2 km" in answer["response"] and "15 min" in answer["response"]
    assert len(answer["routes"]) == 1, "one real route must stay one route"


def test_route_service_down_is_said_plainly(client):
    answer = ask(client, "Best route from CP to ITO")
    assert "isn't answering" in answer["response"]
    assert not answer.get("routes")


def test_route_without_places_asks_for_them(client):
    answer = ask(client, "What is the best route?")
    assert answer["needs_destination"] is True
    assert "Where would you like to go" in answer["response"]


def test_unknown_place_is_named(client):
    answer = ask(client, "from Charbagh to Zzyzx Bazaar")
    assert "Zzyzx Bazaar" in answer["response"]


def test_asking_about_an_accident_does_not_file_a_report(client):
    answer = ask(client, "Is there an accident report near ITO?", latitude=28.6, longitude=77.2)
    assert "submit_incident_report" not in answer["tools_called"]
    assert client.get("/api/v1/agent/authority/incidents").json() == []


def test_report_needs_a_place_and_accidents_mention_112(client):
    assert "Where is" in ask(client, "report a pothole")["response"]
    answer = ask(client, "report an accident near Charbagh")
    assert "112" in answer["response"] and "INC-" in answer["response"]
    assert len(client.get("/api/v1/agent/authority/incidents").json()) == 1


def test_place_in_question_wins_over_device_location():
    place, _ = citizen_agent._place_in("how is the air in Lucknow right now?", (28.6, 77.2))
    assert place[2] == "Lucknow"


def test_operator_gets_measured_plan_results(client):
    body = client.post("/api/v1/agent/authority/chat", json={"query": "What does the off peak plan do?"}).json()
    assert body["simulation"]["wait_change_percent"] > 0, "this plan is worse and the answer must say so"
    assert "SUMO" in body["response"]
