// India's National AQI (CPCB, 2014). Same bands as backend/app/services/cpcb_aqi.py.
const BANDS = [[0, 50], [51, 100], [101, 200], [201, 300], [301, 400], [401, 500]];
const LIMITS = {
  'PM2.5': [30, 60, 90, 120, 250, 380], PM10: [50, 100, 250, 350, 430, 510], 'NO₂': [40, 80, 180, 280, 400, 520],
  'SO₂': [40, 80, 380, 800, 1600, 2400], 'O₃': [50, 100, 168, 208, 748, 940], CO: [1, 2, 10, 17, 34, 46],
};
export const AQI_BANDS = [
  { name: 'Good', color: '#3c9a55', text: '#1f6b36', range: '0–50', advice: 'Clean air. Fine for any outdoor activity.', mask: 'No mask needed' },
  { name: 'Satisfactory', color: '#8fbf4a', text: '#55781d', range: '51–100', advice: 'Fine for most people. Very sensitive people may notice slight discomfort.', mask: 'No mask needed' },
  { name: 'Moderate', color: '#e3b52c', text: '#7c5e06', range: '101–200', advice: 'People with asthma, lung or heart disease, children and older adults should take it easy outdoors.', mask: 'Mask for sensitive people' },
  { name: 'Poor', color: '#e58a2e', text: '#9a5410', range: '201–300', advice: 'Cut down long or hard outdoor exercise. If you have asthma or heart disease, stay in where possible.', mask: 'N95 mask outdoors' },
  { name: 'Very Poor', color: '#d6503f', text: '#a83427', range: '301–400', advice: 'Avoid outdoor exercise. Children, older adults and people with lung or heart disease should stay indoors.', mask: 'N95 mask outdoors' },
  { name: 'Severe', color: '#8d2f4d', text: '#8d2f4d', range: '401–500', advice: 'Stay indoors with windows shut. Get medical help for chest pain or trouble breathing.', mask: 'Go out only if you must, with N95' },
];

export function subIndex(pollutant, value) {
  if (value == null || !(value >= 0)) return null;
  let low = 0;
  for (let i = 0; i < 6; i += 1) {
    const limit = LIMITS[pollutant][i];
    if (value <= limit) return Math.round(BANDS[i][0] + (BANDS[i][1] - BANDS[i][0]) * (value - low) / (limit - low));
    low = limit;
  }
  return 500;
}
export const aqiBand = (aqi) => (aqi == null || !Number.isFinite(Number(aqi)) ? null : AQI_BANDS[Math.max(0, BANDS.findIndex(([, high]) => Number(aqi) <= high))] || AQI_BANDS[5]);

const mean = (values) => { const clean = values.filter((v) => v != null && Number.isFinite(v)); return clean.length ? clean.reduce((a, b) => a + b, 0) / clean.length : null; };
const max8h = (values) => { const windows = []; for (let i = 0; i <= Math.max(0, values.length - 8); i += 1) { const m = mean(values.slice(i, i + 8)); if (m != null) windows.push(m); } return windows.length ? Math.max(...windows) : null; };

/** hours: {pm25, pm10, no2, so2, o3, co} each an hourly list (µg/m³) for the 24 hours that count. */
export function indianAqi(hours) {
  const co = max8h(hours.co || []);
  const parts = Object.entries({
    'PM2.5': mean(hours.pm25 || []), PM10: mean(hours.pm10 || []), 'NO₂': mean(hours.no2 || []), 'SO₂': mean(hours.so2 || []),
    'O₃': max8h(hours.o3 || []), CO: co == null ? null : co / 1000,
  }).map(([name, value]) => [name, subIndex(name, value)]).filter(([, index]) => index != null);
  if (parts.length < 3 || !parts.some(([name]) => name.startsWith('PM'))) return null;
  const [main, aqi] = parts.reduce((best, item) => (item[1] > best[1] ? item : best));
  return { aqi, main, parts: Object.fromEntries(parts), band: aqiBand(aqi) };
}
