"""With an AI key set, our own rules still answer first. Each case here went wrong on the live site on 2 January 2027."""
import json
from datetime import datetime

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

import app.models  # noqa: F401  (registers the tables)
from app.db import Base
from app.services import agent_engine
from app.services.agents import authority_agent, citizen_agent, understand as module

HERE = {"latitude": 26.8467, "longitude": 80.9462, "precise": False}
REFUSAL = {"answer": "The app cannot help with that. It can provide air quality information for a location."}
AIR = {"tool": "get_aqi_snapshot", "available": True, "data_mode_label": "CAMS", "latitude": 26.85, "longitude": 80.95, "current": {"aqi": 212, "category": "Poor", "dominant_pollutant": "PM2.5"}, "health_advice": "Stay in.", "in_6_hours": None}
TRAFFIC = {"tool": "get_traffic_snapshot", "available": True, "data_mode_label": "TomTom", "city": "Lucknow", "note": "", "summary": {"congestion_level": "Low", "mean_congestion_score": 20.7, "heavy_roads_now": 0, "roads_checked": 8},
           "roads": [{"road": "MG Marg", "status": "Normal", "speed_kmph": 27, "usual_kmph": 34}]}


@pytest.fixture()
def db_session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


@pytest.fixture()
def asked(monkeypatch):
    """The model, when it is asked at all, refuses. Returns the windows of time the forecast was asked for."""
    windows = []
    model(monkeypatch, REFUSAL)
    places = {"gomti nagar": (26.85, 81.0, "Gomti Nagar"), "alambagh": (26.81, 80.9, "Alambagh"), "charbagh": (26.83, 80.92, "Charbagh"), "hazratganj": (26.85, 80.94, "Hazratganj"), "munshi pulia": (26.89, 80.99, "Munshi Pulia"), "delhi": (28.61, 77.2, "Delhi"), "lucknow": (26.85, 80.95, "Lucknow")}
    find = lambda text, near: places.get(text.lower().strip(" ?.!"))
    monkeypatch.setattr(citizen_agent, "find_place", find)
    monkeypatch.setattr(agent_engine, "find_place", find)
    monkeypatch.setattr(citizen_agent, "get_air_outlook", lambda lat, lon, when: windows.append(when) or {"tool": "get_air_outlook", "available": True, "data_mode_label": "CAMS", "aqi": 225, "category": "Poor", "main_pollutant": "PM2.5", "pm25_ug_m3": 100, "date": "2027-01-03", "advice_band": 3, "worse_than_day": False, "cleanest_hour": 9})
    for agent in (citizen_agent, authority_agent):
        monkeypatch.setattr(agent, "get_aqi_snapshot", lambda *a: AIR)
        monkeypatch.setattr(agent, "get_traffic_snapshot", lambda *a: TRAFFIC)
    monkeypatch.setattr(citizen_agent, "analyze_routes", lambda *a, **k: {"tool": "analyze_routes", "available": True, "data_mode_label": "OSM", "routes": [{"name": "Fastest", "distance_km": 11.6, "estimated_duration_min": 39, "co2_estimate_g": 700}]})
    return windows


def model(monkeypatch, reply):
    monkeypatch.setattr(module, "get_llm_provider", lambda: ("groq", "stand-in", "stand-in"))
    monkeypatch.setattr(module, "call_llm_synthesis", lambda *a: json.dumps(reply))


def citizen(question, recent=None):
    return citizen_agent.run_citizen_agent(question, recent=recent, **HERE)["response"]


def staff(question, db=None):
    return authority_agent.run_authority_agent(question, db=db)["response"]


def at(monkeypatch, hour):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2027, 1, 2, hour, 18, tzinfo=tz)
    monkeypatch.setattr(citizen_agent, "datetime", Clock)


@pytest.mark.parametrize("question, expected", [
    ("Can my kid play cricket outside today?", "children"), ("my grandfather has breathing trouble, can he sit in the park this evening?", "breathing trouble"),
    ("I have an interview in Gomti Nagar and I'm at Alambagh, how should I get there?", "Alambagh → Gomti Nagar"), ("is the road near Charbagh jammed right now?", "Charbagh"), ("can we have a picnic tomorrow?", "AQI"),
])
def test_normal_questions_are_answered(asked, question, expected):
    answer = citizen(question)
    assert expected in answer and "cannot help" not in answer


@pytest.mark.parametrize("question, expected", [
    ("Which signal plan works best?", "Adaptive peak"), ("school is letting out and it's raining, what should we run?", "Rainy weather"), ("How good is the queue forecast?", "83.4%"), ("सुबह की भीड़ के लिए कौन सी योजना अच्छी है?", "सुबह की भीड़"),
])
def test_staff_questions_are_answered(asked, question, expected):
    answer = staff(question)
    assert expected in answer and "cannot help" not in answer


def test_no_code_words_in_a_traffic_answer(asked):
    for answer in (citizen("traffic near Hazratganj"), staff("traffic in Lucknow now")):
        assert "_" not in answer and "20.7" not in answer and "congestion score" not in answer


def test_reports_are_never_called_simulated(asked, db_session):
    assert "simulat" not in staff("Which reports need attention?", db_session).lower()


def test_briefing_gives_the_real_state(asked, db_session):
    answer = staff("summarise the city for my morning briefing", db_session)
    assert "reports" in answer and "Traffic now" in answer and "AQI 212" in answer


def test_bike_or_metro_weighs_the_metro(asked):
    answer = citizen("should I take bike or metro from Charbagh to Munshi Pulia?")
    assert "metro" in answer and "11.6 km" in answer


@pytest.mark.parametrize("hour, day", [(7, 0), (16, 1)])
def test_a_morning_walk_is_in_the_morning(asked, monkeypatch, hour, day):
    at(monkeypatch, hour)
    assert "9 am" in citizen("when is the best time for a morning walk?")
    assert asked[-1]["day"] == day and 6 <= asked[-1]["first"] <= asked[-1]["last"] <= 10


@pytest.mark.parametrize("question", ["aaj bahar jana safe hai kya?", "Lucknow ki hawa kaisi hai?", "Hazratganj mein traffic kaisa hai?"])
def test_hinglish_gets_a_useful_hindi_answer(asked, question):
    answer = citizen(question)
    assert any(word in answer for word in ("हवा", "AQI लगभग", "यातायात")) and "cannot" not in answer


def test_a_follow_up_keeps_the_earlier_question(asked, monkeypatch):
    at(monkeypatch, 16)
    assert "tomorrow morning" in citizen("and what about tomorrow morning?", ["can my kid play outside today?"])


def test_a_refusal_is_replaced_by_our_help(asked):
    answer = citizen("write me a poem about cars")
    assert "cannot help" not in answer and "**Routes**" in answer


@pytest.mark.parametrize("claim", ["Sensors are working and the queue forecast is moderate.", "The value heavy_roads_now = 0 is low.", "It is safe right now."])
def test_the_model_may_not_say_how_things_are_now(asked, monkeypatch, claim):
    model(monkeypatch, {"answer": claim})
    assert claim not in citizen("tell me something nice") and claim not in staff("tell me something nice")


def test_the_model_helps_with_what_the_rules_cannot_read(asked, monkeypatch):
    model(monkeypatch, {"rewrite": "air in Delhi"})
    found = citizen_agent.run_citizen_agent("my cousin lives in the capital, will she be coughing?", **HERE)
    assert "AQI 212" in found["response"] and found["llm_engine"]["mode"] == "llm" and "weak" not in found


def test_days_beyond_the_forecast_are_not_guessed(asked, monkeypatch):
    at(monkeypatch, 10)      # a Saturday
    assert "two days only" in citizen("can we have a picnic on Thursday?") and not asked
