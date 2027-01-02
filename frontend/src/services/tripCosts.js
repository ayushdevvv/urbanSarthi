// Time and CO₂ for the vehicle someone picks. backend/app/services/trip_costs.py uses the same numbers.
//
// How CO₂ changes with speed was measured in SUMO with the HBEFA 4 engine model, the one Signal Plans uses: grams per km
// and grams per minute, over average speeds of 14 to 50 km/h. It scales the usual factor, which is taken to hold at
// 20 km/h, and stays between 0.7 and 1.6 times that factor.

/** Seconds for the trip. Slow vehicles cannot keep up with a car on open roads, whatever the map's road speed is. */
export function tripSeconds(vehicle, metres, roadSeconds) {
  return vehicle.steadyKmh ? Math.max(roadSeconds, metres / 1000 / vehicle.steadyKmh * 3600) : roadSeconds;
}

/** Grams of CO₂, or null for a vehicle we have no factor for. */
export function tripCo2(vehicle, metres, seconds) {
  if (vehicle.gramsPerKm == null) return null;
  const km = metres / 1000, [perKm, perMinute] = vehicle.engine || [1, 0];
  if (!vehicle.gramsPerKm || km <= 0 || seconds <= 0) return 0;
  const factor = (perKm * km + perMinute * seconds / 60) / (km * (perKm + perMinute * 3));   // 3 minutes per km is 20 km/h
  return vehicle.gramsPerKm * km * Math.min(1.6, Math.max(0.7, factor));
}
