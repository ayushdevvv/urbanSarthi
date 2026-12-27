"""Prediction service for the supplied SUMO generated traffic dataset and XGBoost model."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
import importlib.util

BASE = Path(__file__).resolve().parents[1] / "ml" / "traffic_simulation"

@lru_cache(maxsize=1)
def _load():
    import pandas as pd
    from xgboost import XGBRegressor
    feature_path = BASE / "features.py"
    spec = importlib.util.spec_from_file_location("urbansaarthi_sumo_features", feature_path)
    features = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(features)
    model = XGBRegressor()
    model.load_model(str(BASE / "models" / "queue_model.json"))
    edge_mean = json.loads((BASE / "models" / "edge_mean.json").read_text())
    metrics = json.loads((BASE / "models" / "metrics.json").read_text())
    model_60 = XGBRegressor()
    model_60.load_model(str(BASE / "models" / "queue_model_60min.json"))
    metrics_60 = json.loads((BASE / "models" / "metrics_60min.json").read_text())
    raw = pd.read_csv(BASE / "data" / "raw.csv")
    return pd, features, model, edge_mean, metrics, raw, model_60, metrics_60

# The forecast starts at minute 75 of run 35, one of the runs the model never saw in training.
# Traffic is still light then and a jam forms over the next hour, so the forecast can be
# compared with what the simulation really did afterwards.
FORECAST_MINUTE = 75


@lru_cache(maxsize=1)
def get_simulation_snapshot() -> dict:
    """Forecast 30 minutes ahead on an unseen SUMO run, next to what then happened."""
    pd, features, model, edge_mean, metrics, raw, _model_60, _metrics_60 = _load()
    run_id = int(raw["run_id"].max())
    history = raw[raw["run_id"] == run_id].copy()
    latest_minute = FORECAST_MINUTE
    recorded = history[history["time_min"] == latest_minute + 30]
    history = history[history["time_min"] <= latest_minute].copy()
    history["run_id"] = 0
    if history["time_min"].nunique() < features.MIN_HISTORY:
        raise ValueError("The supplied simulation history is too short for the traffic model")
    built = features.build_features(history, with_target=False, edge_mean=edge_mean)
    latest = built[built["time_min"] == latest_minute].copy()
    predicted = model.predict(latest[features.FEATURE_COLUMNS]).clip(0)
    roads = pd.DataFrame({
        "road": latest["edge_id"].astype(str).values,
        "queue_now": latest["halting"].astype(float).values,
        "predicted_queue_30min": predicted.astype(float),
    })
    roads["level_now"] = [features.LEVEL_NAMES[i] for i in features.queue_to_level(roads["queue_now"].values)]
    roads["level_30min"] = [features.LEVEL_NAMES[i] for i in features.queue_to_level(roads["predicted_queue_30min"].values)]
    roads = roads.sort_values("predicted_queue_30min", ascending=False)
    now_queue = float(roads["queue_now"].sum())
    future_queue = float(roads["predicted_queue_30min"].sum())
    latest_rows = history[history["time_min"] == latest_minute]
    metric = metrics.get("xgboost", {})
    return {
        "mode": "sumo_model", "source": "Supplied SUMO generated dataset and trained XGBoost model",
        "run_id": run_id, "simulation_minute": latest_minute,
        "road_count": int(roads.shape[0]),
        "vehicles_now": int(latest_rows["vehicles"].sum()),
        "queue_now": round(now_queue), "predicted_queue_30min": round(future_queue),
        "recorded_queue_30min": int(recorded["halting"].sum()),
        "queue_change_percent": round((future_queue - now_queue) / max(now_queue, 1) * 100, 1),
        "heavy_roads_now": int((roads["level_now"] == "Heavy").sum()),
        "heavy_roads_30min": int((roads["level_30min"] == "Heavy").sum()),
        "model_metrics": {
            "level_accuracy_percent": round(float(metric.get("level_accuracy", 0)) * 100, 1),
            "mae_vehicles": round(float(metric.get("mae", 0)), 2),
            "r2": round(float(metric.get("r2", 0)), 3),
            "rmse_vehicles": round(float(metric.get("rmse", 0)), 2),
            "no_change_guess_rmse_vehicles": round(float(metrics.get("baseline", {}).get("rmse", 0)), 2),
        },
        "roads": [{
            "road": str(row.road), "queue_now": round(float(row.queue_now)),
            "predicted_queue_30min": round(float(row.predicted_queue_30min), 1),
            "level_now": str(row.level_now), "level_30min": str(row.level_30min),
        } for row in roads.head(12).itertuples(index=False)],
        "note": "Forecast is generated from the supplied SUMO simulation dataset. It is a model scenario, not a live road sensor feed.",
    }



def get_simulation_scenario(minutes: int = 60, step_minutes: int = 5, scenario: str = "baseline") -> dict:
    """The 60-minute forecast, step by step, next to what the simulation really did.

    Minutes 30 and 60 come from two trained models; the steps between are interpolated.
    `scenario` is accepted for older callers only. Earlier versions added an assumed +22% or
    -14% here. Those guesses are gone: the effect of a signal plan is measured in SUMO, see
    app/services/signal_comparison.py.
    """
    pd, features, model_30, edge_mean, metrics_30, raw, model_60, metrics_60 = _load()
    minutes = max(15, min(60, int(minutes)))
    step_minutes = max(1, min(15, int(step_minutes)))
    run = raw[raw["run_id"] == int(raw["run_id"].max())]
    history = run[run["time_min"] <= FORECAST_MINUTE].copy()
    history["run_id"] = 0
    built = features.build_features(history, with_target=False, edge_mean=edge_mean)
    latest = built[built["time_min"] == FORECAST_MINUTE].copy()
    if latest.empty:
        raise ValueError("No usable rows were found at the forecast minute of the supplied traffic run")
    q30 = model_30.predict(latest[features.FEATURE_COLUMNS]).clip(0)
    q60 = model_60.predict(latest[features.FEATURE_COLUMNS]).clip(0)
    current = latest["halting"].astype(float).to_numpy()
    roads = latest["edge_id"].astype(str).to_numpy()

    def level(value: float) -> str:
        return "Free" if value < 3 else "Moderate" if value < 10 else "Heavy"

    timeline = []
    for elapsed in sorted(set(range(0, minutes + 1, step_minutes)) | {minutes}):
        queues = current + (q30 - current) * (elapsed / 30.0) if elapsed <= 30 else q30 + (q60 - q30) * ((elapsed - 30.0) / 30.0)
        queues = [int(round(float(value))) for value in queues.clip(0)]
        recorded = run[run["time_min"] == FORECAST_MINUTE + elapsed]
        recorded_queue = recorded.set_index("edge_id")["halting"].astype(int).to_dict()
        timeline.append({
            "minute": elapsed, "queue_total": sum(queues),
            "recorded_queue_total": int(recorded["halting"].sum()), "vehicles": int(recorded["vehicles"].sum()) if elapsed == 0 else None,
            "heavy_roads": sum(value >= 10 for value in queues), "moderate_roads": sum(3 <= value < 10 for value in queues), "free_roads": sum(value < 3 for value in queues),
            "roads": [{"road": road, "queue": queue, "level": level(queue), "recorded_queue": recorded_queue.get(road)} for road, queue in zip(roads, queues)],
        })
    first, last = timeline[0], timeline[-1]
    from datetime import datetime, timezone
    return {
        "mode": "trained_model_scenario", "scenario": "baseline", "requested_scenario": scenario, "duration_minutes": minutes,
        "step_minutes": step_minutes, "generated_at": datetime.now(timezone.utc).isoformat(),
        "training_data": {"records": int(raw.shape[0]), "simulation_runs": int(raw["run_id"].nunique()), "minutes_per_run": int(raw["time_min"].max()), "road_edges": int(raw["edge_id"].nunique())},
        "models": {"horizon_30": {"mae_vehicles": round(float(metrics_30.get("xgboost", {}).get("mae", 0)), 2), "level_accuracy_percent": round(float(metrics_30.get("xgboost", {}).get("level_accuracy", 0)) * 100, 1)}, "horizon_60": {"mae_vehicles": round(float(metrics_60.get("mae_vehicles", 0)), 2), "level_accuracy_percent": round(float(metrics_60.get("level_accuracy", 0)) * 100, 1), "r2": round(float(metrics_60.get("r2", 0)), 3)}},
        "summary": {"queue_start": first["queue_total"], "queue_end": last["queue_total"], "recorded_queue_end": last["recorded_queue_total"], "queue_change_percent": round((last["queue_total"] - first["queue_total"]) / max(first["queue_total"], 1) * 100, 1), "road_count": len(roads), "heavy_roads_start": first["heavy_roads"], "heavy_roads_end": last["heavy_roads"]},
        "timeline": timeline,
        "notes": [
            "Trained on 28 simulated runs and tested on 8 runs it had never seen, each 180 minutes long on 80 roads.",
            "The start point is minute 75 of an unseen run. The recorded line shows what the simulation did next.",
            "This is a forecast for a simulated road grid, not a live camera or sensor feed.",
        ],
    }
