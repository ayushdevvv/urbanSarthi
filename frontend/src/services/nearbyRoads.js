import { api } from './api/client.js';

const metres = (lat1, lon1, lat2, lon2) => { const k = Math.PI / 180, x = (lon2 - lon1) * k * Math.cos((lat1 + lat2) / 2 * k), y = (lat2 - lat1) * k; return Math.round(Math.hypot(x, y) * 6371000); };

/** Names of main roads straight from OpenStreetMap, for when our own server can't be reached. */
async function roadsFromMap({ latitude, longitude }, radius) {
  const query = `[out:json][timeout:8];way(around:${radius},${latitude},${longitude})["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"]["name"];out tags center 60;`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const payload = await Promise.any(['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'].map(async (url) => {
      const response = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: controller.signal });
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }));
    const roads = new Map();
    (payload.elements || []).forEach((item) => {
      const name = item.tags?.name;
      if (!name || !item.center || roads.has(name)) return;
      roads.set(name, { id: `map-${item.id}`, road_name: name, latitude: item.center.lat, longitude: item.center.lon, distance_meters: metres(latitude, longitude, item.center.lat, item.center.lon), status: 'No reading' });
    });
    return [...roads.values()].sort((a, b) => a.distance_meters - b.distance_meters).slice(0, 12);
  } finally { clearTimeout(timer); }
}

export async function loadNearbyRoads(place, radius = 2500) {
  try {
    const data = await api.get(`/traffic/nearby-roads?latitude=${place.latitude}&longitude=${place.longitude}&radius_m=${radius}`, { timeoutMs: 25000, fallbackGraceMs: 0 });
    if (data?.roads?.length) return { roads: data.roads, at: data.generated_at, live: data.roads.some((road) => road.current_speed_kmph != null) };
  } catch { /* fall through to the public map */ }
  const roads = await roadsFromMap(place, radius).catch(() => []);
  if (!roads.length) throw new Error('Road information isn’t loading right now. Please try again in a minute.');
  return { roads, at: new Date().toISOString(), live: false };
}
