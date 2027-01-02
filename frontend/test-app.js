// Checks the parts of the app that do real work. Run with: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'node_modules', '.app-test');
await build({ root, logLevel: 'error', configFile: false, publicDir: false, build: { ssr: true, outDir: out, emptyOutDir: true, rollupOptions: { input: { metro: 'src/services/metroPlanner.js', cpcb: 'src/services/cpcb.js', air: 'src/services/airQuality.js', plans: 'src/services/signalPlans.js', routes: 'src/services/routeOptions.js', routing: 'src/services/publicRouting.js', format: 'src/utils/format.js', hindi: 'src/context/translationRuntime.js', client: 'src/services/api/client.js', roads: 'src/services/gridRoads.js', areas: 'src/services/roadAreas.js', stations: 'src/services/hindiStations.js', costs: 'src/services/tripCosts.js' }, preserveEntrySignatures: 'exports-only', output: { entryFileNames: '[name].mjs', chunkFileNames: '[name].mjs' } } } });
const load = (name) => import(pathToFileURL(path.join(out, `${name}.mjs`)));
const memory = new Map();
const storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) };
Object.assign(globalThis, { localStorage: storage, sessionStorage: storage });
let count = 0;
const test = async (name, run) => { await run(); count += 1; console.log(`✓ ${name}`); };

const metro = await load('metro'), cpcb = await load('cpcb'), air = await load('air'), plans = await load('plans'), routes = await load('routes'), format = await load('format'), hindi = await load('hindi'), client = await load('client'), roads = await load('roads'), routing = await load('routing'), areas = await load('areas'), stations = await load('stations'), costs = await load('costs');

await test('metro: direct, interchange and wrong-city journeys', () => {
  const direct = metro.planMetroJourney('Rajiv Chowk', 'Akshardham').options[0];
  assert.equal(direct.changes, 0); assert.equal(direct.legs[0].stops, 6);
  assert.equal(metro.planMetroJourney('Charbagh', 'Munshi Pulia', 'lucknow').options[0].stops, 11);
  assert.ok(metro.planMetroJourney('Vaishali', 'Hauz Khas').options[0].changes >= 1);
  assert.match(metro.planMetroJourney('Hazratganj', 'Saket').reason, /Lucknow Metro/);
});
await test('metro: every station can be reached from every line of its city', () => {
  for (const city of ['delhi', 'lucknow']) {
    const names = metro.metroStations.filter((s) => s.city === city).map((s) => s.name);
    names.forEach((name) => assert.ok(name === names[0] || metro.planMetroJourney(names[0], name, city).options.length, `${names[0]} → ${name}`));
  }
});
await test('air: CPCB bands and report', () => {
  assert.deepEqual([30, 60, 90, 120, 250].map((v) => cpcb.subIndex('PM2.5', v)), [50, 100, 200, 300, 400]);
  const time = Array.from({ length: 49 }, (_, i) => new Date(Date.UTC(2026, 0, 1, i)).toISOString().slice(0, 16));
  const flat = (v) => time.map(() => v);
  const report = air.readAirReport({ current: { time: time[24] }, hourly: { time, pm2_5: flat(100), pm10: flat(180), nitrogen_dioxide: flat(30), sulphur_dioxide: flat(5), ozone: flat(20), carbon_monoxide: flat(500) } });
  assert.equal(report.band.name, 'Poor'); assert.equal(report.main, 'PM2.5'); assert.equal(report.forecast.length, 25);
});
await test('signal plans: worse plans are called worse', async () => {
  const merged = plans.mergePlans(await plans.loadComparisons()).sort(plans.byBenefit);
  assert.equal(merged.length, 12);
  assert.equal(plans.verdict(merged[0]).tone, 'better'); assert.equal(plans.verdict(merged.at(-1)).tone, 'worse');
  merged.forEach((plan) => { assert.ok(plan.name && plan.rationale); assert.equal(plan.frames.length, plan.baseFrames.length); });
  const landing = fs.readFileSync(path.join(root, 'src/pages/landing/PortalLanding.jsx'), 'utf8');
  ['avg_wait_s', 'avg_queue', 'co2_kg'].forEach((key) => assert.ok(landing.includes(`<b>${format.formatChange(merged[0].change_percent[key])}</b>`), `landing page must match the measured ${key}`));
});
await test('grid roads have readable names', async () => { const data = await plans.loadComparisons(); data.roads.forEach((id) => assert.match(roads.gridRoad(id).name, /^(Avenue|1st|2nd|3rd|4th)/)); });
await test('routes: “Least CO₂” goes by CO₂, not by distance', () => {
  const list = [{ id: 'short', duration_seconds: 900, distance_meters: 4000, co2: 820 }, { id: 'flowing', duration_seconds: 600, distance_meters: 5000, co2: 700 }, { id: 'unknown', duration_seconds: 700, distance_meters: 4500, co2: null }];
  assert.equal(routes.sortRoutes(list, 'fastest')[0].id, 'flowing'); assert.equal(routes.sortRoutes(list, 'shortest')[0].id, 'short');
  assert.deepEqual(routes.sortRoutes(list, 'cleanest').map((r) => r.id), ['flowing', 'short', 'unknown']);
  assert.ok(routes.preferencesFor('car').some(([id]) => id === 'cleanest')); assert.ok(!routes.preferencesFor('walk').some(([id]) => id === 'cleanest'));
});
await test('trip costs: same numbers as the server (tests/test_judge_fixes.py)', () => {
  const { car, two_wheeler: bike, auto, e_rickshaw: rick } = routes.VEHICLES;
  assert.equal(Math.round(costs.tripCo2(car, 10000, 3600)), 2384); assert.equal(Math.round(costs.tripCo2(car, 10000, 1200)), 1056);
  assert.equal(Math.round(costs.tripCo2(bike, 10000, 1200)), 454); assert.equal(costs.tripCo2(rick, 10000, 1200), 0);
  assert.equal(costs.tripSeconds(car, 10000, 600), 600); assert.equal(Math.round(costs.tripSeconds(auto, 10000, 600)), 857);
});
await test('arrival: says so when it is another day', () => {
  const now = new Date('2027-01-02T12:00:00+05:30');
  assert.doesNotMatch(format.formatArrival(new Date('2027-01-02T13:00:00+05:30'), now), /tomorrow|Jan/i);
  assert.match(format.formatArrival(new Date('2027-01-03T02:00:00+05:30'), now), /tomorrow|3 Jan/i);
});
await test('times without a zone are read as UTC', () => assert.equal(format.formatDateTime('2026-12-27T10:18:51.8'), format.formatDateTime('2026-12-27T10:18:51.8Z')));
await test('Hindi: whole phrases only, units untouched', () => {
  assert.equal(hindi.toHindi('12 min'), '12 मिनट'); assert.equal(hindi.toHindi('3 of 5 roads are slow'), '5 में से 3 सड़कें धीमी हैं');
  assert.equal(hindi.toHindi('PM2.5'), null); assert.equal(hindi.toHindi('3:00 pm'), null); assert.equal(hindi.toHindi('Air quality on Traffic Street'), null);
});
await test('a slow server gets the full time the page allows', async () => {
  Object.assign(globalThis, { window: globalThis, CustomEvent: class { constructor(type, init) { Object.assign(this, { type }, init); } } });
  globalThis.dispatchEvent = () => true; globalThis.location = { pathname: '/' };
  globalThis.fetch = (url, { signal, headers }) => new Promise((resolve, reject) => { assert.ok(headers.get('X-Visitor-ID')); signal.addEventListener('abort', () => reject(signal.reason)); setTimeout(() => resolve(new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })), 900); });
  assert.deepEqual(await client.api.get('/traffic/nearby-roads?x=1', { timeoutMs: 5000, fallbackGraceMs: 0 }), { ok: true });
});
// Real answers from the Valhalla router for Charbagh to Hazratganj, saved on 31 December 2026.
const saved = JSON.parse(fs.readFileSync(path.join(root, 'test-routes.json'), 'utf8'));
await test('routes: options 2 and 3 never drive into a dead end and back', async () => {
  const trip = ({ time, length, shape }) => ({ trip: { legs: [{ shape }], summary: { time, length } } });
  let avoided = 0;
  globalThis.fetch = async (url, options = {}) => {
    const answer = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    if (!String(url).includes('valhalla')) return new Response('{}', { status: 503 });
    const body = JSON.parse(options.body);
    if (body.exclude_locations) { avoided += 1; return answer(trip(avoided % 2 ? saved.round1 : saved.round2)); }
    return answer(trip(body.locations.length > 2 ? saved.spur : saved.best));
  };
  const from = { latitude: 26.83242, longitude: 80.9231122, label: 'Charbagh' }, to = { latitude: 26.8475285, longitude: 80.9432003, label: 'Hazratganj' };
  const list = await routes.planRoutes({ from, to, vehicle: 'car', preference: 'fastest' });
  assert.deepEqual(list.map((route) => Math.round(route.duration_seconds)), [735, 762, 1002]);
  list.forEach((route) => assert.ok(routing.doubledBackMeters(route) <= 60));
});
await test('air: the worst hour counts the night, the best hour is in the day', () => {
  const forecast = Array.from({ length: 25 }, (_, i) => ({ time: `2026-12-${i < 6 ? 27 : 28}T${String((18 + i) % 24).padStart(2, '0')}:00+05:30`, pm25: [100, 112, 123, 130, 140, 146, 151, 156, 157, 153, 145, 136, 129, 125, 117, 111, 102, 81, 63, 54, 48, 47, 53, 68, 85][i] }));
  const hours = air.bestOutdoorHours(forecast);
  assert.equal(hours.worst.pm25, 157); assert.equal(hours.best.pm25, 47);
});
await test('marked roads: each vehicle is counted once, on the road it is on', () => {
  const marked = [areas.newArea('north_south', []), areas.newArea('east_west', [])];
  const at = (x, y, type = 'car') => ({ vehicle_type: type, box: [x * 800 - 10, y * 450 - 10, x * 800 + 10, y * 450 + 10] });
  const photo = { analysed_size: { width: 800, height: 450 }, detections: [at(0.2, 0.4), at(0.3, 0.5, 'bus'), at(0.7, 0.5), at(0.5, 0.05), { vehicle_type: null, box: [0, 0, 9, 9] }] };
  const demand = areas.countByRoad(photo, marked);
  assert.equal(demand.north_south_through.count, 2); assert.equal(demand.north_south_through.counts.bus, 1); assert.equal(demand.east_west_through.count, 1);
  assert.equal(areas.busiestByRoad([demand, areas.countByRoad({ ...photo, detections: [at(0.7, 0.5), at(0.8, 0.5)] }, marked)]).east_west_through.count, 2);
  assert.ok(areas.bothRoadsMarked(marked) && !areas.bothRoadsMarked(marked.slice(0, 1)));
  areas.moveArea(marked[0].corners, -5, 5).flat().forEach((value) => assert.ok(value >= 0 && value <= 1));
  assert.deepEqual(areas.areasForServer([...marked, areas.newArea('north_south', marked)]).map((item) => item.id), ['north_south_through', 'east_west_through', 'north_south_through_3']);
});
await test('Hindi metro questions find both stations, in order', () => {
  assert.deepEqual(stations.hindiMetroTrip('चारबाग से हजरतगंज मेट्रो'), ['Charbagh', 'Hazratganj']);
  assert.deepEqual(stations.hindiMetroTrip('मुंशी पुलिया से आलमबाग बस स्टेशन मेट्रो से कैसे जाएँ?'), ['Munshi Pulia', 'Alambagh Bus Station']);
  assert.equal(stations.hindiMetroTrip('मेट्रो कब चलती है?'), null);
});
await test('a server that is down is described in plain words', async () => {
  globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
  await assert.rejects(client.api.get('/health-check', { timeoutMs: 300, fallbackGraceMs: 0 }), (error) => { assert.doesNotMatch(error.message, /fetch/i); assert.match(error.message, /server isn’t answering/); return true; });
});
fs.rmSync(out, { recursive: true, force: true });
console.log(`\n${count} checks passed`);
