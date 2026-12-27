// Checks the parts of the app that do real work. Run with: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'node_modules', '.app-test');
await build({ root, logLevel: 'error', configFile: false, publicDir: false, build: { ssr: true, outDir: out, emptyOutDir: true, rollupOptions: { input: { metro: 'src/services/metroPlanner.js', cpcb: 'src/services/cpcb.js', air: 'src/services/airQuality.js', plans: 'src/services/signalPlans.js', routes: 'src/services/routeOptions.js', format: 'src/utils/format.js', hindi: 'src/context/translationRuntime.js', client: 'src/services/api/client.js', roads: 'src/services/gridRoads.js' }, preserveEntrySignatures: 'exports-only', output: { entryFileNames: '[name].mjs', chunkFileNames: '[name].mjs' } } } });
const load = (name) => import(pathToFileURL(path.join(out, `${name}.mjs`)));
const memory = new Map();
const storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) };
Object.assign(globalThis, { localStorage: storage, sessionStorage: storage });
let count = 0;
const test = async (name, run) => { await run(); count += 1; console.log(`✓ ${name}`); };

const metro = await load('metro'), cpcb = await load('cpcb'), air = await load('air'), plans = await load('plans'), routes = await load('routes'), format = await load('format'), hindi = await load('hindi'), client = await load('client'), roads = await load('roads');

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
await test('routes: sorting never treats missing pollution as clean', () => {
  const list = [{ id: 'a', duration_seconds: 600, distance_meters: 5000, pollution_score: null }, { id: 'b', duration_seconds: 700, distance_meters: 4000, pollution_score: 90 }];
  assert.equal(routes.sortRoutes(list, 'fastest')[0].id, 'a'); assert.equal(routes.sortRoutes(list, 'cleanest')[0].id, 'b');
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
fs.rmSync(out, { recursive: true, force: true });
console.log(`\n${count} checks passed`);
