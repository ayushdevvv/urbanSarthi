"""India's National Air Quality Index (CPCB, 2014) from pollutant concentrations.

Particles, NO2 and SO2 use 24-hour averages; ozone and CO use the highest 8-hour average.
The index is the worst sub-index, and CPCB asks for at least three pollutants, one of them PM.
"""
from __future__ import annotations

BANDS = ((0, 50), (51, 100), (101, 200), (201, 300), (301, 400), (401, 500))
CATEGORIES = ("Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe")
# Upper concentration of each band. CO is in mg/m3, everything else in ug/m3.
LIMITS = {
    "PM2.5": (30, 60, 90, 120, 250, 380),
    "PM10": (50, 100, 250, 350, 430, 510),
    "NO2": (40, 80, 180, 280, 400, 520),
    "SO2": (40, 80, 380, 800, 1600, 2400),
    "O3": (50, 100, 168, 208, 748, 940),
    "CO": (1, 2, 10, 17, 34, 46),
}
ADVICE = (
    "Air is clean. Fine for any outdoor activity.",
    "Fine for most people. Very sensitive people may notice slight breathing discomfort.",
    "People with asthma, lung or heart disease, children and older adults should take it easy outdoors.",
    "Cut down long or hard outdoor exercise. People with asthma or heart disease should stay in where possible and keep medicines close.",
    "Avoid outdoor exercise. Wear a well-fitted N95 mask outside. Children, older adults and people with lung or heart disease should stay indoors.",
    "Stay indoors with windows shut. Go out only if you must, with an N95 mask. Get medical help for chest pain or trouble breathing.",
)


def sub_index(pollutant: str, value: float | None) -> int | None:
    if value is None or value < 0:
        return None
    low = 0.0
    for limit, (index_low, index_high) in zip(LIMITS[pollutant], BANDS):
        if value <= limit:
            return round(index_low + (index_high - index_low) * (value - low) / (limit - low))
        low = float(limit)
    return 500


def category_index(aqi: float) -> int:
    return next((i for i, (_, high) in enumerate(BANDS) if aqi <= high), 5)


def _mean(values: list) -> float | None:
    clean = [float(v) for v in values if v is not None]
    return sum(clean) / len(clean) if clean else None


def _max_8h(values: list) -> float | None:
    windows = [_mean(values[i:i + 8]) for i in range(max(1, len(values) - 7))]
    windows = [w for w in windows if w is not None]
    return max(windows) if windows else None


def indian_aqi(last_24h: dict[str, list]) -> dict | None:
    """last_24h holds hourly lists named pm25, pm10, no2, so2, o3 (ug/m3) and co (ug/m3)."""
    co = _max_8h(last_24h.get("co", []))
    values = {
        "PM2.5": _mean(last_24h.get("pm25", [])), "PM10": _mean(last_24h.get("pm10", [])),
        "NO2": _mean(last_24h.get("no2", [])), "SO2": _mean(last_24h.get("so2", [])),
        "O3": _max_8h(last_24h.get("o3", [])), "CO": co / 1000 if co is not None else None,
    }
    parts = {name: sub_index(name, value) for name, value in values.items()}
    parts = {name: value for name, value in parts.items() if value is not None}
    if len(parts) < 3 or not {"PM2.5", "PM10"} & set(parts):
        return None
    main = max(parts, key=parts.get)
    band = category_index(parts[main])
    return {"aqi": parts[main], "category": CATEGORIES[band], "main_pollutant": main, "advice": ADVICE[band], "sub_indices": parts, "standard": "CPCB National AQI, 24-hour average"}
