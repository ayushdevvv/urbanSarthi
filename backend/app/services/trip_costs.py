"""Time and CO₂ for the vehicle someone picks. frontend/src/services/tripCosts.js uses the same numbers.

How CO₂ changes with speed was measured in SUMO with the HBEFA 4 engine model, the one Signal Plans uses: grams per km
and grams per minute, over average speeds of 14 to 50 km/h (the car fit explains 95% of the variation). It scales the
app's usual factor, which is taken to hold at 20 km/h, and stays between 0.7 and 1.6 times that factor.
"""
from __future__ import annotations

# grams of CO₂ per km at 20 km/h, (grams per km, grams per minute) from SUMO, and the average a vehicle can keep up, in km/h.
# Legal top speeds: autos 50 and two-wheelers 60 km/h (S.O. 1522(E), 2018); e-rickshaws 25. An average is about 85% of that.
VEHICLES = {
    "car": (149, (41.6, 95.8), None), "two_wheeler": (57, (25.6, 13.5), 51), "auto": (79, (25.6, 13.5), 42), "e_rickshaw": (0, (1, 0), 21),
}


def trip_duration(vehicle: str, distance_m: float, road_seconds: float) -> float:
    steady = VEHICLES[vehicle][2]
    return max(road_seconds, distance_m / 1000 / steady * 3600) if steady else road_seconds


def trip_co2(vehicle: str, distance_m: float, seconds: float) -> float:
    grams, (per_km, per_minute), _ = VEHICLES[vehicle]
    km = distance_m / 1000
    if not grams or km <= 0 or seconds <= 0:
        return 0.0
    factor = (per_km * km + per_minute * seconds / 60) / (km * (per_km + per_minute * 3))      # 3 minutes per km is 20 km/h
    return grams * km * min(1.6, max(0.7, factor))
