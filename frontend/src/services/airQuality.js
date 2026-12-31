import { api } from './api/client.js';
import { readLocalRecord, saveLocalRecord } from './apiSnapshot.js';
import { indianAqi, subIndex, aqiBand } from './cpcb.js';

const FIELDS = 'pm2_5,pm10,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide';
const NAMES = { pm25: 'pm2_5', pm10: 'pm10', no2: 'nitrogen_dioxide', so2: 'sulphur_dioxide', o3: 'ozone', co: 'carbon_monoxide' };

async function fetchDirect(latitude, longitude) {
  const params = new URLSearchParams({ latitude, longitude, timezone: 'Asia/Kolkata', past_hours: 24, forecast_hours: 25, current: `us_aqi,${FIELDS}`, hourly: FIELDS });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${params}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`Air quality service returned ${response.status}`);
    return await response.json();
  } finally { clearTimeout(timer); }
}

/** Turn hourly pollutants into the Indian AQI now and for each of the next 24 hours. */
export function readAirReport(payload) {
  const hourly = payload?.hourly || {}, times = hourly.time || [];
  const window = (end) => Object.fromEntries(Object.entries(NAMES).map(([key, field]) => [key, (hourly[field] || []).slice(Math.max(0, end - 24), end)]));
  const nowIndex = Math.min(24, times.length - 1);
  const now = times.length >= 24 ? indianAqi(window(nowIndex + 1)) : null;
  if (!now) throw new Error('The air quality service has no usable readings for this place.');
  const current = payload.current || {};
  const forecast = [];
  for (let i = nowIndex; i < times.length && forecast.length < 25; i += 1) {
    const result = indianAqi(window(i + 1));
    const pm25 = hourly.pm2_5?.[i];
    // The AQI is a 24-hour average, so it moves slowly. PM2.5 for the hour shows when it is best to go out.
    if (result) forecast.push({ time: `${times[i]}:00+05:30`, aqi: result.aqi, band: result.band, pm25, pm25Band: aqiBand(subIndex('PM2.5', pm25)) });
  }
  return {
    aqi: now.aqi, band: now.band, main: now.main, parts: now.parts, usAqi: current.us_aqi ?? null,
    updatedAt: current.time ? `${current.time}:00+05:30` : new Date().toISOString(),
    pollutants: { pm25: current.pm2_5, pm10: current.pm10, no2: current.nitrogen_dioxide, o3: current.ozone, so2: current.sulphur_dioxide, co: current.carbon_monoxide },
    forecast,
  };
}

/** The cleanest daytime hour (5 am to 10 pm), when people can go out, and the dirtiest hour of the whole day ahead, night included. */
export function bestOutdoorHours(forecast) {
  const ahead = forecast.slice(1).filter((row) => row.pm25 != null);
  const day = ahead.filter((row) => { const hour = Number(row.time.slice(11, 13)); return hour >= 5 && hour <= 21; });
  if (day.length < 4) return null;
  return { best: day.reduce((a, b) => (b.pm25 < a.pm25 ? b : a)), worst: ahead.reduce((a, b) => (b.pm25 > a.pm25 ? b : a)) };
}

export async function loadAirReport(latitude, longitude) {
  const key = `air-in:${Number(latitude).toFixed(2)}:${Number(longitude).toFixed(2)}`;
  for (const source of [() => fetchDirect(latitude, longitude), () => api.get(`/aqi/hourly?latitude=${latitude}&longitude=${longitude}`, { timeoutMs: 12000, fallbackGraceMs: 0 })]) {
    try {
      const report = readAirReport(await source());
      saveLocalRecord(key, report);
      return { ...report, savedAt: null };
    } catch { /* try the next source */ }
  }
  const saved = readLocalRecord(key);
  if (saved && Date.now() - saved.savedAt < 12 * 3600 * 1000) return { ...saved.value, savedAt: saved.savedAt };
  throw new Error('The air quality service isn’t answering right now. Please try again in a minute.');
}
