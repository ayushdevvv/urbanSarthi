"""The optional language model. It is replaced by a stand-in here: no key, no internet."""
import json

import pytest

from app.services.agents import base, citizen_agent, understand as module
from app.services.agents.understand import understand


@pytest.fixture()
def no_keys(monkeypatch):
    for name in ("GEMINI_API_KEY", "OPENAI_API_KEY", "GROQ_API_KEY"):
        monkeypatch.setenv(name, "")


def _model_says(monkeypatch, reply):
    monkeypatch.setattr(module, "get_llm_provider", lambda: ("groq", "stand-in", "stand-in"))
    monkeypatch.setattr(module, "call_llm_synthesis", lambda *args: reply if isinstance(reply, str) else json.dumps(reply))


def test_without_a_key_nothing_is_sent(no_keys, monkeypatch):
    monkeypatch.setattr(base.httpx, "post", lambda *a, **k: pytest.fail("no request may leave without a key"))
    assert base.get_llm_provider()[0] == "fallback"
    assert understand("hello", [], "citizen", "en") is None
    assert base.call_llm_synthesis("s", "q", []) is None


@pytest.mark.parametrize("name, provider", [("GEMINI_API_KEY", "gemini"), ("OPENAI_API_KEY", "openai"), ("GROQ_API_KEY", "groq")])
def test_any_one_key_switches_it_on(no_keys, monkeypatch, name, provider):
    monkeypatch.setenv(name, "stand-in")
    assert base.get_llm_provider()[:2] == (provider, "stand-in")


def test_a_failed_call_falls_back_to_our_own_rules(no_keys, monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "stand-in")
    def broken(*args, **kwargs):
        raise base.httpx.ConnectError("offline")
    monkeypatch.setattr(base.httpx, "post", broken)
    assert understand("anything", [], "citizen", "en") is None


def test_the_model_may_reword_a_question(monkeypatch):
    _model_says(monkeypatch, {"rewrite": "route to Gomti Nagar"})
    assert understand("I am late for class in Gomti Nagar", [], "citizen", "en") == {"rewrite": "route to Gomti Nagar"}


def test_the_model_may_not_file_a_report(monkeypatch):
    _model_says(monkeypatch, {"rewrite": "report accident at Hazratganj"})
    assert understand("tell me a story about an accident", [], "citizen", "en") is None


@pytest.mark.parametrize("answer, kept", [("PM2.5 is dust finer than 2.5 micrometres.", True), ("The auto fare is 73 rupees.", False)])
def test_a_number_from_nowhere_is_refused(monkeypatch, answer, kept):
    _model_says(monkeypatch, {"answer": answer})
    assert bool(understand("tell me", [], "citizen", "en")) is kept


@pytest.mark.parametrize("reply", ["", "Sure! Here you go", "{not json}", "{}"])
def test_a_reply_we_cannot_read_is_ignored(monkeypatch, reply):
    _model_says(monkeypatch, reply)
    assert understand("question", [], "authority", "en") is None


def test_emergencies_never_wait_for_the_model(monkeypatch):
    monkeypatch.setattr(citizen_agent, "understand", lambda *a, **k: pytest.fail("an emergency must be answered at once"), raising=False)
    assert "112" in citizen_agent.run_citizen_agent("someone is hurt on Ashok Marg", latitude=26.8467, longitude=80.9462, precise=False)["response"]
