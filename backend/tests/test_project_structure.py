"""Where the models and the supplied files live."""
from pathlib import Path

import app.models as models
import app.schemas as schemas
from app.services.sumo_runner import NETWORK
from app.services.traffic_detection import DEFAULT_MODEL_PATH, model_path


def test_database_and_request_models_import_from_one_place():
    for name in ("AqiObservation", "CityAlert", "CityCluster", "TrafficObservation"):
        assert getattr(models, name).__module__.startswith("app.models")
    for name in ("AqiObservationIn", "RoutePlanIn", "SignalPlanCreateIn", "TrafficObservationIn"):
        assert getattr(schemas, name).__module__.startswith("app.schemas")


def test_supplied_model_files_are_present():
    folder = Path(__file__).resolve().parents[1] / "models"
    assert NETWORK.is_file() and DEFAULT_MODEL_PATH.is_file()
    assert (folder / "aqi" / "model_config.json").is_file()
    assert (folder / "traffic_forecast" / "queue_model.json").is_file()


def test_another_detector_can_be_chosen_in_the_settings(monkeypatch, tmp_path):
    from app.core.config import settings

    detector = tmp_path / "detector.pt"
    detector.write_bytes(b"placeholder")
    monkeypatch.delenv("TRAFFIC_MODEL_PATH", raising=False)
    monkeypatch.setattr(settings, "traffic_model_path", str(detector), raising=False)
    assert model_path() == detector
