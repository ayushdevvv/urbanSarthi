import { api } from './api/client.js';
import { doubledBackMeters, findPublicRoadRoutes } from './publicRouting.js';
import { tripCo2, tripSeconds } from './tripCosts.js';

// Tailpipe CO₂ in grams per km, from the fuel figures in backend/app/services/emissions.py. steadyKmh is the average a
// vehicle can keep up: about 85% of its legal top speed (two-wheelers 60, autos 50, e-rickshaws 25, school buses 40 km/h).
export const VEHICLES = {
  car: { label: 'Car (petrol)', mode: 'driving', gramsPerKm: 149, engine: [41.6, 95.8] },
  two_wheeler: { label: 'Two-wheeler', mode: 'driving', gramsPerKm: 57, engine: [25.6, 13.5], steadyKmh: 51, topKmh: 60 },
  auto: { label: 'Auto-rickshaw (CNG)', mode: 'driving', gramsPerKm: 79, engine: [25.6, 13.5], steadyKmh: 42, topKmh: 50 },
  e_rickshaw: { label: 'E-rickshaw', mode: 'driving', gramsPerKm: 0, steadyKmh: 21, topKmh: 25 },
  walk: { label: 'Walking', mode: 'walking', gramsPerKm: 0 },
  cycle: { label: 'Cycling', mode: 'cycling', gramsPerKm: 0 },
  ambulance: { label: 'Ambulance', mode: 'driving', gramsPerKm: null, always: 'fastest' },
  school_bus: { label: 'School bus', mode: 'driving', gramsPerKm: null, steadyKmh: 34, topKmh: 40 },
};
export const PREFERENCES = [['fastest', 'Fastest'], ['shortest', 'Shortest'], ['cleanest', 'Least CO₂']];
/** "Least CO₂" only means something for a vehicle with an exhaust that we have a figure for. */
export const preferencesFor = (vehicle) => PREFERENCES.filter(([id]) => id !== 'cleanest' || VEHICLES[vehicle].gramsPerKm > 0);
const PROFILE = { ambulance: 'ambulance', school_bus: 'school_bus', walk: 'pedestrian' };

const metresBetween = ([lon1, lat1], [lon2, lat2]) => {
  const k = Math.PI / 180, x = (lon2 - lon1) * k * Math.cos((lat1 + lat2) / 2 * k), y = (lat2 - lat1) * k;
  return Math.hypot(x, y) * 6371000;
};
const sample = (route, n = 24) => { const c = route.geometry.coordinates; return Array.from({ length: n }, (_, i) => c[Math.round(i * (c.length - 1) / (n - 1))]); };
const isRoad = (route) => route?.data_quality === 'road-network-route' && (route.geometry?.coordinates || []).length > 1;
export const measuredAir = (route) => { const air = route?.itinerary?.mobile_air_quality_exposure; return air?.available ? air : null; };

export function sortRoutes(routes, preference) {
  const by = {
    fastest: (a, b) => a.duration_seconds - b.duration_seconds || a.distance_meters - b.distance_meters,
    shortest: (a, b) => a.distance_meters - b.distance_meters || a.duration_seconds - b.duration_seconds,
    // A longer road that keeps moving can burn less than a short one full of stops.
    cleanest: (a, b) => (a.co2 ?? Infinity) - (b.co2 ?? Infinity) || a.distance_meters - b.distance_meters,
  }[preference];
  return [...routes].sort(by);
}

/** Ask our server and the public map router together; keep up to three routes that really differ. */
export async function planRoutes({ from, to, vehicle, preference }) {
  const { mode } = VEHICLES[vehicle];
  const [server, direct] = await Promise.allSettled([
    api.post('/routing/plan', { origin_latitude: from.latitude, origin_longitude: from.longitude, destination_latitude: to.latitude, destination_longitude: to.longitude, origin_label: from.label, destination_label: to.label, preference, modes: [mode], journey_profile: PROFILE[vehicle] || 'general' }, { timeoutMs: 20000 }),
    findPublicRoadRoutes({ origin: from, destination: to, mode, preference }),
  ]);
  const found = [...(server.status === 'fulfilled' ? server.value?.routes || [] : []), ...(direct.status === 'fulfilled' ? direct.value : [])].filter(isRoad);
  const kept = [];
  for (const route of found) {
    if (kept.length && doubledBackMeters(route) > 60) continue;      // an extra option must not drive into a dead end and back
    const points = sample(route);
    const same = kept.some((other) => { const line = other.geometry.coordinates; return points.filter((p) => line.some((q) => metresBetween(p, q) <= 40)).length / points.length >= 0.95; });
    if (!same) kept.push(route);
    if (kept.length === 3) break;
  }
  if (!kept.length) throw new Error('The routing service isn’t answering right now. Please try again in a minute, or open this trip in Google Maps.');
  return kept.map((route, index) => {
    const seconds = tripSeconds(VEHICLES[vehicle], route.distance_meters, route.duration_seconds);
    return { ...route, id: `route-${index + 1}`, duration_seconds: seconds, co2: tripCo2(VEHICLES[vehicle], route.distance_meters, seconds) };
  });
}

export function googleMapsUrl({ from, to, vehicle, route }) {
  const line = route?.geometry?.coordinates || [];
  const via = line.length > 8 ? [0.25, 0.5, 0.75].map((f) => line[Math.round((line.length - 1) * f)]).map(([lon, lat]) => `${lat},${lon}`) : [];
  const params = new URLSearchParams({ api: '1', origin: `${from.latitude},${from.longitude}`, destination: `${to.latitude},${to.longitude}`, travelmode: { walking: 'walking', cycling: 'bicycling' }[VEHICLES[vehicle].mode] || 'driving' });
  if (via.length) params.set('waypoints', via.join('|'));
  return `https://www.google.com/maps/dir/?${params}`;
}
