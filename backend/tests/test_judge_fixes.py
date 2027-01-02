"""Places, emergencies, staff Hindi, upload limits and trip costs."""
import pytest

from app.services import trip_costs
from app.services.agents import citizen_agent
from app.services.agents.authority_agent import run_authority_agent

CENTRE = {"latitude": 26.8467, "longitude": 80.9462}


def _ask(client, query, **extra):
    response = client.post("/api/v1/agent/citizen/chat", json={"query": query, **CENTRE, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_report_without_a_place_is_not_saved_at_the_city_centre(client):
    body = _ask(client, "report an accident", precise=False)
    assert body["needs_place"] is True and "{place}" in body["complete_with"]
    assert "INC-" not in body["response"]


def test_a_report_from_the_persons_own_position_is_saved(client):
    assert "INC-" in _ask(client, "report a pothole here", precise=True)["response"]


@pytest.mark.parametrize("question", ["someone is hurt on Ashok Marg", "ambulance number", "There is a fire near Charbagh", "मेरे पिता घायल हैं"])
def test_emergencies_start_with_112(question):
    answer = citizen_agent.run_citizen_agent(question, **CENTRE, precise=False)["response"]
    assert "112" in answer.split("\n")[0]


def test_an_accident_offers_a_report_but_sends_nothing(client, monkeypatch):
    monkeypatch.setattr(citizen_agent, "find_place", lambda *a, **k: (26.85, 80.946, "Hazratganj, Lucknow"))
    body = _ask(client, "There is an accident near Hazratganj", precise=False)
    assert body["suggestions"] and "INC-" not in body["response"]


@pytest.mark.parametrize("question, word", [("बारिश के लिए कौन सी योजना?", "बारिश"), ("शिकायतें कितनी हैं?", "शिकायत"), ("पूर्व-पश्चिम में भीड़ है, कौन सी योजना चलाएँ?", "शाम की भीड़")])
def test_staff_questions_in_hindi_get_hindi_answers(client, question, word):
    body = client.post("/api/v1/agent/authority/chat", json={"query": question, "language": "hi"}).json()
    assert word in body["response"]


def test_staff_assistant_never_gives_the_sensors_position():
    assert "AKTU" not in run_authority_agent("where is the sensor?")["response"]


def test_a_huge_video_is_refused_before_it_is_read(client):
    response = client.post("/api/v1/traffic-detection/analyze-video", headers={"content-length": str(900 * 1024 * 1024), "content-type": "multipart/form-data; boundary=x"}, content=b"")
    assert response.status_code == 413


def test_slower_traffic_costs_more_co2_and_bikes_cost_less():
    """frontend/test-app.js checks the same numbers, so the chat and the Route planner agree."""
    assert round(trip_costs.trip_co2("car", 10_000, 3600)) == 2384
    assert round(trip_costs.trip_co2("car", 10_000, 1200)) == 1056
    assert round(trip_costs.trip_co2("two_wheeler", 10_000, 1200)) == 454
    assert trip_costs.trip_co2("e_rickshaw", 10_000, 1200) == 0


def test_slow_vehicles_take_longer_on_fast_roads():
    assert trip_costs.trip_duration("car", 10_000, 600) == 600
    assert round(trip_costs.trip_duration("auto", 10_000, 600)) == 857
