"""The questions the assistants once got wrong, and close relatives of them. No network is used."""
from datetime import datetime, timedelta

import pytest

from app.services import agent_engine
from app.services.agents import citizen_agent
from app.services.agents.authority_agent import run_authority_agent
from app.services.agents.citizen_words import asked_time, outdoor_question, plain_english, travel_choice, without_times

LUCKNOW = {"latitude": 26.8467, "longitude": 80.9462}


@pytest.mark.parametrize("question, plan", [
    ("Traffic is heavy east–west. Which plan?", "Evening rush"),
    ("Heavy north–south this evening. Which plan?", "Adaptive peak"),
    ("School is closing and it is heavy north to south. Which plan?", "Adaptive peak"),
    ("north-south is empty but east-west is packed, what should I do?", "Evening rush"),
    ("East-west is busier than north-south", "Evening rush"),
    ("heavy on north-south and east-west, which plan?", "Balanced"),
    ("What does the evening plan do?", "Evening rush"),
    ("What does the off peak plan do?", "Off-peak"),
])
def test_plan_follows_the_traffic_described(question, plan):
    answer = run_authority_agent(question)
    assert f"**{plan}**" in answer["response"]
    assert answer["simulation"]["plan"] == plan


def test_no_plan_is_sold_when_fixed_timing_was_better():
    assert run_authority_agent("Moderate traffic, which plan?")["response"].startswith("Keep the fixed 42/42 timing")


def test_a_named_plan_in_the_wrong_traffic_gets_a_better_one():
    response = run_authority_agent("Is adaptive peak good for east-west traffic?")["response"]
    assert "**Adaptive peak**" in response and "**Evening rush** did best" in response


def test_area_names_are_not_directions(monkeypatch):
    monkeypatch.setattr("app.services.agents.authority_agent.get_traffic_snapshot", lambda *_: {"tool": "get_traffic_snapshot", "available": False, "note": "offline"})
    assert run_authority_agent("traffic in South Delhi")["signal_strategy"] is None


@pytest.fixture
def air(monkeypatch):
    """Two dirty nights and a fixed forecast, so the numbers in the answers can be checked."""
    start = datetime.now(citizen_agent.INDIA).replace(tzinfo=None, minute=0, second=0, microsecond=0) - timedelta(hours=24)
    times = [start + timedelta(hours=i) for i in range(96)]
    hourly = {"time": [t.isoformat(timespec="minutes") for t in times], "pm2_5": [70 + (10 if t.hour < 9 else 0) - t.hour / 10 for t in times], "pm10": [110] * 96, "nitrogen_dioxide": [20] * 96, "sulphur_dioxide": [5] * 96, "ozone": [30] * 96, "carbon_monoxide": [400] * 96}

    class Reply:
        raise_for_status = staticmethod(lambda: None)
        json = staticmethod(lambda: {"hourly": hourly, "current": {"pm2_5": 70, "pm10": 110}})
    monkeypatch.setattr(agent_engine.httpx, "get", lambda *a, **k: Reply())
    monkeypatch.setattr(citizen_agent, "find_place", lambda text, near: agent_engine.KNOWN_LANDMARKS.get(text.lower().strip(" ?."), None) or ((*agent_engine.CITY_CENTRES[text.lower()], text.title()) if text.lower() in agent_engine.CITY_CENTRES else None))
    monkeypatch.setattr(agent_engine, "find_place", citizen_agent.find_place)
    monkeypatch.setattr(citizen_agent, "understand", lambda *a: None)


@pytest.mark.parametrize("question", [
    "My father has asthma. Is it safe for him to go out tomorrow morning?",
    "Is it safe for my father with asthma to go to the park tomorrow morning in Lucknow?",
    "मेरे पिता को दमा है। क्या कल सुबह उनका बाहर जाना सुरक्षित है?",
    "papa ko asthma hai, kal subah bahar jana safe hai?",
])
def test_health_questions_get_the_forecast_and_advice(air, question):
    answer = citizen_agent.run_citizen_agent(question, **LUCKNOW)
    assert answer["tools_called"] == ["get_air_outlook"]
    assert "AQI" in answer["response"] and "112" in answer["response"]
    english = question.isascii() and not question.startswith("papa ko")      # Hindi typed in English letters is answered in Hindi
    assert ("asthma" if english else "दमा") in answer["response"]
    assert ("tomorrow morning" if english else "कल सुबह") in answer["response"]


@pytest.mark.parametrize("question, expected", [
    ("लखनऊ की हवा कैसी है?", ["get_aqi_snapshot"]), ("क्या गोमती नगर में हवा साफ़ है?", ["get_aqi_snapshot"]), ("हवा कैसी है", ["get_aqi_snapshot"]),
    ("lucknow ki hawa kaisi hai", ["get_aqi_snapshot"]), ("How is the air in Lucknow?", ["get_aqi_snapshot"]), ("how will the air be in Lucknow tomorrow?", ["get_air_outlook"]),
])
def test_air_in_both_languages(air, question, expected):
    answer = citizen_agent.run_citizen_agent(question, **LUCKNOW)
    assert answer["tools_called"] == expected
    assert ("हवा" in answer["response"] or "AQI लगभग" in answer["response"]) == (not question.isascii() or " ki hawa " in question)


def test_hindi_site_gets_hindi_answers_to_english_suggestions(air):
    assert "लखनऊ की हवा" in citizen_agent.run_citizen_agent("How is the air in Lucknow?", language="hi", **LUCKNOW)["response"]


@pytest.mark.parametrize("hindi, english", [
    ("चारबाग से हज़रतगंज कैसे जाएँ?", "from charbagh to hazratganj"), ("मुझे चारबाग रेलवे स्टेशन से गोमती नगर जाना है", "from charbagh to gomti nagar"),
    ("charbagh se hazratganj kaise jaaye", "from charbagh to hazratganj"), ("गोमती नगर में ट्रैफ़िक कैसा है?", "traffic near gomti nagar"), ("घर से निकल जाऊँ? हवा ठीक है?", "air safe"), ("आलमबाग के पास गड्ढा है, शिकायत दर्ज करो", "report pothole near alambagh"),
])
def test_hindi_is_read_as_the_same_english_question(hindi, english):
    assert " ".join(plain_english(hindi).split()) == english


def test_hindi_route(air, monkeypatch):
    monkeypatch.setattr(citizen_agent, "analyze_routes", lambda *a, **k: {"tool": "analyze_routes", "available": True, "data_mode_label": "Routes · OpenStreetMap", "routes": [{"name": "Fastest route", "distance_km": 3.1, "estimated_duration_min": 12, "co2_estimate_g": 500}]})
    response = citizen_agent.run_citizen_agent("चारबाग से हज़रतगंज", **LUCKNOW)["response"]
    assert "3.1 किमी" in response and "12 मिनट" in response


def test_ordinary_routes_still_work(air, monkeypatch):
    monkeypatch.setattr(citizen_agent, "analyze_routes", lambda *a, **k: {"tool": "analyze_routes", "available": True, "data_mode_label": "Routes", "routes": [{"name": "Fastest route", "distance_km": 3.1, "estimated_duration_min": 12, "co2_estimate_g": 500}]})
    for question in ("From Charbagh to Hazratganj", "charbagh to hazratganj", "how do I go to Hazratganj", "Is it safe to go from Charbagh to Hazratganj?"):
        assert citizen_agent.run_citizen_agent(question, **LUCKNOW)["tools_called"][0] == "analyze_routes", question


def test_times_and_sentences():
    now = datetime(2027, 1, 2, 15, 0)
    assert asked_time("tomorrow morning", now)["date"].day == 3
    assert asked_time("is it ok this morning", now)["date"].day == 3      # this morning is over
    assert asked_time("at 7 pm", now) | {"date": None} == {"date": None, "first": 19, "last": 19, "day": 0, "part": None, "clock": True}
    assert asked_time("how is the air", now) is None
    assert without_times("in Lucknow tomorrow morning") == "in Lucknow"
    assert outdoor_question("traffic near Hazratganj") is None and outdoor_question("how do I get to Kids Zone") is None


# --- Questions about a plan to avoid, or the reason for a result ---

def test_a_plan_to_avoid_is_not_a_plan_to_use():
    response = run_authority_agent("Which plan should I avoid?")["response"]
    assert response.startswith("Avoid **Off-peak**") and "Use **" not in response and "Adaptive peak" not in response
    assert run_authority_agent("Which plan should I avoid in heavy north-south traffic?")["response"].startswith("Avoid **Freight priority**")
    assert "No need to avoid it" in run_authority_agent("Should I avoid evening rush?")["response"]


def test_why_gets_a_reason_and_not_only_numbers():
    response = run_authority_agent("Why is off-peak worse?")["response"]
    assert "33% longer" in response and "Why:" in response and "19 minutes of every hour" in response and "as much traffic" in response
    assert "27 seconds instead of 45" in run_authority_agent("Why is adaptive peak the best?")["response"]


def test_every_plan_that_changed_waiting_has_a_reason():
    from app.services.agents.authority_agent import _reasons, comparison_summaries
    assert [plan["name"] for plan in comparison_summaries() if abs(plan["change_percent"]["avg_wait_s"]) >= 1 and not _reasons(plan)] == []


# --- "Bike or metro?" ---

@pytest.mark.parametrize("question, recent", [
    ("My father has asthma. Bike or metro?", []), ("Bike or metro?", ["My father has asthma. Is it safe to go out?", "How is the air in Lucknow?"]),
    ("I have asthma, should I take the bike or the metro from Charbagh to Hazratganj?", []), ("मेरे पिता को दमा है। बाइक या मेट्रो?", []),
])
def test_asthma_counts_when_choosing_how_to_travel(air, monkeypatch, question, recent):
    monkeypatch.setattr(citizen_agent, "analyze_routes", lambda *a, **k: {"tool": "analyze_routes", "available": True, "data_mode_label": "Routes", "routes": [{"name": "Fastest route", "distance_km": 3.1, "estimated_duration_min": 12}]})
    response = citizen_agent.run_citizen_agent(question, recent=recent, **LUCKNOW)["response"]
    if question.startswith("मेरे"):
        assert "दमा" in response and "मेट्रो बेहतर" in response and "112" in response
    else:
        assert "someone with asthma, the metro is the better choice" in response and "112" in response
        assert ("earlier" in response) == bool(recent) and ("3.1 km" in response) == ("from" in question)


def test_choices_without_a_condition_and_questions_that_are_not_choices(air):
    response = citizen_agent.run_citizen_agent("Bike or metro?", **LUCKNOW)["response"]
    assert "Take the metro" in response and "asthma" not in response
    assert "no metro" in citizen_agent.run_citizen_agent("bike or metro in Goa?", **LUCKNOW)["response"]
    assert travel_choice("My father has asthma. Is it safe for him to walk tomorrow morning?") == []
    assert travel_choice("From Charbagh to Hazratganj by car with kids") == [] and travel_choice("metro and bus near me") == []


# --- Which pollutant, and which morning ---

def test_the_forecast_names_its_date_and_pollutant(air):
    response = citizen_agent.run_citizen_agent("How will the air be in Lucknow tomorrow morning?", **LUCKNOW)["response"]
    tomorrow = datetime.now(citizen_agent.INDIA) + timedelta(days=1)
    assert f"({tomorrow.day} {tomorrow:%b})" in response and "Mostly from PM2.5, about 7" in response


def test_after_midnight_both_mornings_are_given(air, monkeypatch):
    today = datetime.now(citizen_agent.INDIA)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return today.replace(hour=2, minute=0)
    start = today.replace(tzinfo=None, hour=2, minute=0, second=0, microsecond=0) - timedelta(hours=24)
    hourly = {"time": [(start + timedelta(hours=i)).isoformat(timespec="minutes") for i in range(96)], "pm2_5": [75] * 48 + [110] * 48, "pm10": [110] * 96, "nitrogen_dioxide": [20] * 96, "ozone": [30] * 96, "sulphur_dioxide": [5] * 96, "carbon_monoxide": [400] * 96}
    monkeypatch.setattr(agent_engine.httpx, "get", lambda *a, **k: type("Reply", (), {"raise_for_status": lambda self: None, "json": lambda self: {"hourly": hourly}})())
    monkeypatch.setattr(citizen_agent, "datetime", Clock)
    response = citizen_agent.run_citizen_agent("Is the air safe tomorrow morning in Lucknow for asthma?", **LUCKNOW)["response"]
    assert "If you meant this morning" in response and f"({today.day} {today:%b})" in response
