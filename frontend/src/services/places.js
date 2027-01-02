import { api } from './api/client.js';
import { searchPublicPlaces } from './publicRouting.js';

const near = (a, b) => (Number(a.latitude) - Number(b.latitude)) ** 2 + (Number(a.longitude) - Number(b.longitude)) ** 2;
/** Short label: the first two parts of a long map address. */
export const shortPlace = (label) => { const parts = String(label || '').split(',').map((x) => x.trim()).filter((x) => x && !/^\d{6}$/.test(x) && !/^India$/i.test(x)); return [...new Set(parts)].slice(0, 2).join(', '); };

/** Find a place by name. When several match, the one nearest the chosen city wins. */
export async function findPlace(text, city = null) {
  const query = String(text || '').trim();
  if (query.length < 2) throw new Error('Type a place, area or address.');
  let results = [], searched = false;
  try { results = (await api.get(`/routing/geocode?q=${encodeURIComponent(query)}&limit=6`, { timeoutMs: 13000, fallbackGraceMs: 0 }))?.results || []; searched = true; } catch { /* ask the map service directly below */ }
  if (!results.length) { try { results = await searchPublicPlaces(query, 5); } catch { if (!searched) throw new Error('Place search isn’t answering right now. Please try again in a minute.'); } }
  if (!results.length) throw new Error(`We couldn’t find “${query}” on the map. Check the spelling, try a nearby landmark, or add the city name.`);
  const named = results.find((item) => String(item.label).toLowerCase() === query.toLowerCase());
  const best = named || (city && !query.includes(',') ? [...results].sort((a, b) => near(a, city) - near(b, city))[0] : results[0]);
  return { latitude: Number(best.latitude), longitude: Number(best.longitude), label: shortPlace(best.label) || query };
}

/** The device's position, with a readable name. */
export function locateMe() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This browser can’t share your location. Type a place instead.')); return; }
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const point = { latitude: coords.latitude, longitude: coords.longitude, label: 'Your location' };
      try { const found = await api.get(`/routing/reverse-geocode?latitude=${coords.latitude}&longitude=${coords.longitude}`, { timeoutMs: 6000, fallbackGraceMs: 0 }); if (found?.label) point.label = shortPlace(found.label); } catch { /* the position still works without a name */ }
      resolve(point);
    }, (error) => reject(new Error(error.code === 1 ? 'Location is blocked for this site. Allow it in your browser, or type a place.' : 'We couldn’t get your location. Type a place instead.')), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}
