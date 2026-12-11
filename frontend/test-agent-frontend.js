// Source-level smoke tests for the traffic-first UrbanSaarthi authority workspace.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const hasBackendSource = fs.existsSync(path.join(root, '../backend/app/api/traffic.py'));
const readBackend = (relativePath) => hasBackendSource ? fs.readFileSync(path.join(root, '../backend', relativePath), 'utf8') : '';
const assert = (condition, message) => {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
};

console.log('--- RUNNING URBANSARTHI WORKSPACE SMOKE TESTS ---');
const app = read('src/App.jsx');
for (const [route, component] of [
  ['traffic-lab', 'TrafficVisionPage'], ['traffic-simulation', 'TrafficInfoPage'],
  ['digital-twin', 'SignalPlansPage'], ['aqi-forecast', 'AirQualityOverviewPage'],
  ['carbon', 'CarbonImpactPage'], ['iot', 'IotNetworkPage'],
]) assert(app.includes(`path="${route}"`) && app.includes(`<${component}`), `${route} page must be registered`);
assert(app.includes('Navigate to="control"'), 'Authority workspace must open on City overview');
assert(app.includes('path="traffic-model" element={<Navigate to="/authority/traffic-lab" replace />}'), 'Legacy traffic-model URL must open the OpenCV/YOLO Traffic Lab');
assert(app.includes('path="signal-plans" element={<Navigate to="/authority/digital-twin" replace />}'), 'Legacy signal-plan URL must open Digital Twin');
console.log('✓ Traffic-first route structure and legacy route repairs verified');

const layout = read('src/components/layout/AuthorityLayout.jsx');
for (const target of ['/authority/control', '/authority/traffic-lab', '/authority/traffic-simulation', '/authority/digital-twin', '/authority/aqi-forecast', '/authority/carbon', '/authority/iot']) {
  assert(layout.includes(target), `Navigation must include ${target}`);
}
assert(layout.includes("label: 'Overview'") && layout.includes('OVERVIEW') && layout.includes('AIR QUALITY') && layout.includes('FIELD NETWORK') && layout.includes('TRAFFIC'), 'Navigation must group traffic, AQI, overview and field network');
const navPositions = ['/authority/traffic-lab', '/authority/traffic-agent', '/authority/traffic-simulation', '/authority/digital-twin', '/authority/aqi-forecast', '/authority/carbon'];
assert(navPositions.every((target, index) => index === 0 || layout.indexOf(navPositions[index - 1]) < layout.indexOf(target)), 'Sidebar order must be Traffic Lab → Traffic Simulation → Digital Twin → AQI Forecast → CO₂ Emissions');
assert(layout.indexOf("label: 'TRAFFIC'") < layout.indexOf("label: 'AIR QUALITY'"), 'Traffic section must appear before Air Quality');
assert(layout.includes("label: 'Traffic Agent', to: '/authority/traffic-agent', icon: Bot"), 'Traffic Agent must be a separate, visible destination in the Traffic navigation group');
assert(!layout.includes("to: '/authority/signals'") && !layout.includes("to: '/authority/analytics'") && !layout.includes("to: '/authority/traffic-analysis'"), 'Unrelated secondary routes must stay out of the primary workspace navigation');
assert(!layout.includes('API configuration'), 'Technical API configuration label must not be shown in the main navigation');
console.log('✓ Traffic-first sidebar order and user-facing labels verified');
const trafficLabPage = read('src/pages/citizen/TrafficVisionPage.jsx');
assert(!trafficLabPage.includes('PremiumLoadingScreen') && trafficLabPage.includes('InlineLoadingIndicator') && trafficLabPage.includes('analyzeScene'), 'Traffic Lab must render immediately and show in-panel progress only during analysis');
assert(trafficLabPage.includes('isVerifiedTrafficReport') && trafficLabPage.includes('if (requestSent) {') && trafficLabPage.includes('setPreviewReport(makeTrafficRecoveryReport(mode, confidence, file.name))'), 'Traffic Lab must ignore old saved local recovery values and show recovery output only after an actual analysis request fails');
assert(!/<(Activity|Bot)\b/.test(trafficLabPage), 'Traffic Lab must not reference the missing Activity/Bot icons that previously crashed its render');
const firstNavGroup = layout.indexOf("label: 'OVERVIEW'");
const trafficNavGroup = layout.indexOf("label: 'TRAFFIC'");
const airNavGroup = layout.indexOf("label: 'AIR QUALITY'");
assert(firstNavGroup >= 0 && firstNavGroup < trafficNavGroup && trafficNavGroup < airNavGroup, 'Sidebar order must be Overview → Traffic → Air Quality');
const resourceHook = read('src/hooks/useApiResource.js');
assert(resourceHook.includes('fallbackAfterMs') && resourceHook.includes('setTimeout') && resourceHook.includes('setFallbackReady(true)'), 'Overview continuity view must reveal after five seconds while late live data can still replace it');
const errorBoundary = read('src/components/shared/WorkspaceErrorBoundary.jsx');
assert(layout.includes('WorkspaceErrorBoundary') && errorBoundary.includes('componentDidCatch') && errorBoundary.includes('Try again'), 'A route render error must show a recoverable workspace screen instead of a blank page');
const trafficSimulationPage = read('src/pages/citizen/TrafficInfoPage.jsx');
assert(!trafficSimulationPage.includes('PremiumLoadingScreen') && trafficSimulationPage.includes('actionLoading') && trafficSimulationPage.includes('InlineLoadingIndicator'), 'Traffic Simulation must open its workspace immediately and show in-page progress only after an explicit run');
const carbonEntryPage = read('src/pages/authority/CarbonImpactPage.jsx');
assert(carbonEntryPage.includes('void estimate({ silent: true })') && carbonEntryPage.includes('evidence?.counts') && carbonEntryPage.includes('useState(null)') && !carbonEntryPage.includes('SAMPLE_VEHICLE_COUNTS'), 'CO2 must calculate from previously saved video evidence only and otherwise open without invented results');
const polishCss = read('src/styles/workspace-polish.css');
assert(polishCss.includes('.authority-app.dark .ul-lab') && polishCss.includes('.authority-app:not(.dark) .ul-lab') && polishCss.includes('.authority-app.dark .aqi-forecast-panel') && polishCss.includes('.authority-app.dark .digital-twin-page'), 'Traffic Lab, AQI Forecast and Digital Twin must have explicit dark-mode treatments');

const shellCss = read('src/styles/app-shell-refinement.css');
assert(shellCss.includes('.authority-app .sidebar') && shellCss.includes('.citizen-app .citizen-header') && shellCss.includes('.citizen-app .citizen-nav-item.active'), 'Shared authority sidebar and citizen navigation must receive the app-wide responsive theme');
assert(layout.includes('aria-expanded={mobileOpen}') && layout.includes('aria-controls=\"authority-sidebar\"') && layout.includes('useEffect(() => { setMobileOpen(false); }, [location.pathname])'), 'Authority mobile navigation must be accessible and close after route navigation');
const citizenLayout = read('src/components/layout/CitizenLayout.jsx');
assert(citizenLayout.includes('aria-label=\"Citizen navigation\"') && citizenLayout.includes('aria-label={dark ?'), 'Citizen navigation and utility controls must be accessible');
const appContext = read('src/context/AppContext.jsx');
assert(appContext.includes('useState(false)') && !appContext.includes("getItem('us_theme')"), 'The green light theme must be the default after refresh, not an old persisted dark preference');
assert(app.includes('RouteScrollReset') && app.includes('window.scrollTo'), 'Navigation between pages must reset scroll position');

const aqi = read('src/pages/authority/AirQualityOverviewPage.jsx');
assert(aqi.includes('loadLocationAirQuality'), 'AQI overview must use the API plus direct provider fallback');
for (const endpoint of ['/aqi/nearby', '/air-intelligence/hotspots']) assert(aqi.includes(endpoint), `AQI overview must use ${endpoint}`);
for (const feature of ['AqiDial', 'AqiForecastTrend', '24-hour AQI forecast', 'Expected peak', '24h average', 'Nearby sensor network', 'Priority locations']) assert(aqi.includes(feature), `AQI overview must include ${feature}`);
assert(app.includes('path="aqi-forecast" element={<AirQualityOverviewPage forecastFocus />}'), 'Authority must provide a dedicated AQI forecast view without adding another sidebar item');
const airService = read('src/services/airQuality.js');
assert(airService.includes('hasUsAqiForecast') && airService.includes('forecast_provider') && airService.includes('fetchOpenMeteoAirQuality') && airService.includes("forecast_hours: '24'"), 'AQI service must supplement a non-US-AQI forecast with a comparable 24-hour US AQI timeline when available');
assert(aqi.includes('US AQI · 0–500') && aqi.includes('OpenWeather AQI · 1–5') && aqi.includes('matchingCurrentValue'), 'AQI forecast must keep provider index scales separate');
assert(aqi.includes('makeReferenceAirReport') && aqi.includes('makeReferenceStations') && aqi.includes('makeReferenceHotspots') && aqi.includes("status: 'reference_fallback'") && aqi.includes('Promise.allSettled'), 'AQI forecast must show provider data and retain its independent request-level error handling without blocking page navigation');
console.log('✓ AQI-centred overview and visualisations verified');

const carbon = read('src/pages/authority/CarbonImpactPage.jsx');
assert(carbon.includes('/air-intelligence/emissions/estimate'), 'Carbon workspace must use the emissions estimator');
assert(carbon.includes('result.by_class'), 'Carbon workspace must render vehicle-class emissions');
assert(carbon.includes('CO₂') && carbon.includes('NOx') && carbon.includes('PM'), 'Carbon workspace must report multiple pollutants');
console.log('✓ Carbon and pollutant estimator verified');

const iot = read('src/pages/authority/IotNetworkPage.jsx');
for (const endpoint of ['/overview', '/vehicles', '/heatmap', '/hotspots', '/coverage', '/assets/impact', '/interventions']) assert(iot.includes(endpoint), `Mobile intelligence workspace must retrieve ${endpoint}`);
for (const endpoint of ['/devices/provision', '/telemetry/batch', '/interventions/evaluate']) assert(iot.includes(endpoint), `Mobile intelligence workspace must connect ${endpoint}`);
assert(iot.includes('X-IoT-Admin-Key') && iot.includes('const [adminKey, setAdminKey]') && !iot.includes('localStorage.setItem'), 'Browser provisioning must use an in-session admin key without persisting secrets');
assert(iot.includes('No telemetry yet') && iot.includes('not official CPCB AQI'), 'Mobile sensor screens must distinguish missing telemetry and PM concentration from official AQI');
assert(iot.includes('acknowledged') && iot.includes('resolved') && iot.includes('school') && iot.includes('hospital'), 'Mobile intelligence workspace must support human-reviewed interventions and sensitive assets');
console.log('✓ Mobile intelligence network, device provisioning and decision workspaces verified');

const trafficInfo = read('src/pages/citizen/TrafficInfoPage.jsx');
assert(trafficInfo.includes('buildReferenceScenario') && trafficInfo.includes('trafficSimulationSeed') && trafficInfo.includes('setScenarioData(buildReferenceScenario(trafficSimulationSeed, overrideScenario))'), 'Traffic Simulation must render the bundled SUMO reference scenario when its API and saved response are unavailable');
assert(trafficInfo.includes('Keep the workspace visible.') && trafficInfo.includes('traffic-loading-panel') && trafficInfo.includes('traffic-action-progress') && !trafficInfo.includes('if (loading) return'), 'Traffic Simulation must render its controls immediately and keep action progress inside the page');
assert(trafficInfo.includes('moderate_roads: null') && trafficInfo.includes('free_roads: null'), 'Traffic fallback must not invent unprovided road-category counts');
const carbonPage = read('src/pages/authority/CarbonImpactPage.jsx');
assert(!carbonPage.includes('SAMPLE_VEHICLE_COUNTS') && !carbonPage.includes('seeded_preview') && carbonPage.includes('setResult(null)'), 'CO2 workspace must not start with invented data or stale calculated results');
assert(carbonPage.includes('estimateLocally(numericCounts, distance)') && carbonPage.includes("calculation_source: 'Emissions estimate'"), 'CO2 workspace must calculate locally only after the platform estimator fails');
const traffic = read('src/pages/citizen/TrafficVisionPage.jsx');
assert(traffic.includes('/traffic-detection/analyze-video'), 'Traffic Lab must call the video-analysis API');
assert(traffic.includes('/authority/traffic-agent') && !traffic.includes('/traffic-detection/ops-workflow'), 'Traffic Lab must hand the workflow to a separate Traffic Agent page');
assert(traffic.includes('approach_rois'), 'Traffic Lab must support camera ROI calibration');
assert(traffic.includes('saveLatestVisionEvidence'), 'Traffic Lab must hand vehicle counts to the emissions estimator');
const evidenceStore = read('src/services/visionEvidence.js');
assert(evidenceStore.includes('airtraffic.latestVisionEvidence') && evidenceStore.includes('LEGACY_STORAGE_KEY'), 'Video evidence storage must use the neutral key and preserve existing saved evidence');
console.log('✓ Existing traffic video and operations workflow preserved');
const html = read('index.html');
const brand = read('src/components/shared/BrandMark.jsx');
assert(html.includes('href="/urbansaarthi-logo.png"'), 'Official UrbanSaarthi logo must be linked in the browser shell');
assert(brand.includes('src="/urbansaarthi-logo.png"'), 'Every shared header must use the supplied UrbanSaarthi logo');
assert(fs.existsSync(path.join(root, 'public/urbansaarthi-logo.png')), 'Linked UrbanSaarthi logo must exist in the public assets');
assert(!fs.existsSync(path.join(root, 'public/urbansaarthi-mark.svg')), 'Superseded SVG mark must not be used in any shell');
assert(read('src/components/layout/CitizenLayout.jsx').includes('<img src="/urbansaarthi-logo.png"'), 'Citizen account avatar must use the supplied PNG logo');
assert(read('src/components/layout/AuthorityLayout.jsx').includes('<img src="/urbansaarthi-logo.png"'), 'Authority profile must use the supplied PNG logo');
const routePlanner = read('src/pages/citizen/RoutePlannerPage.jsx');
assert(routePlanner.includes('buildGoogleMapsUrl') && routePlanner.includes('routeOptions'), 'Route planner must link each mapped route to Google Maps and draw alternatives');
assert(routePlanner.includes('slice(0, 3)') && routePlanner.includes('3 road routes mapped'), 'Route planner must expose a three-route comparison state');
assert(routePlanner.includes('String.fromCharCode(65 + index)') || routePlanner.includes('Route A'), 'Route planner should label distinct road alternatives');
assert(routePlanner.includes('route-carbon-grid') && routePlanner.includes('route-emission-card'), 'Each route alternative must have a dedicated premium carbon card');
assert(routePlanner.includes('sortRouteOptions') && routePlanner.includes('const displayRoutes') && routePlanner.includes('preference_match === preference'), 'Route cards and map must prioritize the geometry returned for the active preference');
assert(routePlanner.includes("lastAutoKey.current = '';") && routePlanner.includes('planRunRef.current += 1;') && routePlanner.includes('destination.resolved, mode, preference, journeyProfile]'), 'Editing or swapping locations must cancel stale requests, and route preferences / journey profiles must trigger a fresh route search.');
assert(routePlanner.includes('preference: requestedPreference') && routePlanner.includes("preference === 'shortest'") && routePlanner.includes('distance_meters'), 'Shortest, balanced and cleanest must request and rank real mapped alternatives using their own criteria.');
assert(routePlanner.includes('setResult(null); setSelectedRouteId(null);') && routePlanner.includes('Checking live road-routing providers'), 'Route planning must show progress while fresh road paths are requested');
assert(routePlanner.includes('Promise.all([') && routePlanner.includes('resolveMappedPlace(originQuery)') && routePlanner.includes('resolveMappedPlace(destinationQuery)'), 'Route submit must resolve both typed endpoints together instead of stopping after the first unresolved place');
assert(routePlanner.includes('estimateRouteOnly(') && routePlanner.includes('No road path is available for this estimate'), 'If road routing is unavailable, return an honest estimate without drawing a fake path');
assert(routePlanner.includes('Lowest CO₂') && routePlanner.includes('vs lowest') && routePlanner.includes('formatCO2'), 'Route cards must compare route-specific CO2 estimates');
const routeStyles = read('src/styles/citizen.css');
assert(routeStyles.includes('.route-carbon-grid') && routeStyles.includes('.route-emission-card') && routeStyles.includes('@media(max-width:700px){.route-carbon-grid{grid-template-columns:1fr'), 'Route carbon cards must have responsive premium styling');
const publicRouting = read('src/services/publicRouting.js');
assert(publicRouting.includes('OSRM_BASES') && publicRouting.includes('requestValhalla') && publicRouting.includes('detourWaypoints'), 'Route fallback must query multiple OSM routers and forced road-network waypoints');
assert(trafficInfo.includes('/traffic/nearby-roads') && trafficInfo.includes('navigator.geolocation') && trafficInfo.includes('Traffic on nearby roads') && trafficInfo.includes('searchPublicPlaces'), 'Citizen traffic conditions must use device location, resilient place search and named nearby road conditions.');
const trafficApi = readBackend('app/api/traffic.py');
if (hasBackendSource) {
  assert(trafficApi.includes('@router.get("/nearby-roads"') && trafficApi.includes('_tomtom_road_flow') && trafficApi.includes('TrafficObservation') && trafficApi.includes('out body geom qt 70'), 'Nearby-road traffic must use named road geometry and measured provider or recent junction observations.');
  assert(trafficApi.includes('def _closest_point_on_road') && trafficApi.includes('ratio = 0.0 if length_sq <= 1e-9'), 'Nearby traffic must snap to the closest point along each road segment, not only a distant OSM vertex.');
  const nearbyTrafficApi = trafficApi.slice(trafficApi.indexOf('@router.get("/nearby-roads"'), trafficApi.indexOf('@router.get("/current"'));
  assert(trafficApi.includes('status": "No reading"') && !nearbyTrafficApi.includes('get_simulation_snapshot'), 'Nearby traffic must not infer heavy/slow/moving labels from a simulation.');
  const routingBackend = readBackend('app/services/routing.py');
  assert(routingBackend.includes('"shortest": (1.00') && routingBackend.includes('"cleanest": (0.82') && routingBackend.includes('"balanced": (0.55'), 'Backend route preferences must change route-engine costing as well as result order.');
}
const responsiveShell = read('src/styles/app-shell-refinement.css');
assert(responsiveShell.includes('@media (max-width: 800px)') && responsiveShell.includes('@media (max-width: 520px)'), 'Shared navigation must adapt across tablet and phone widths.');
assert(read('src/pages/citizen/traffic-simulation.css').includes('@media (max-width: 420px)'), 'Nearby traffic cards and map controls must adapt to narrow phones.');
assert(publicRouting.includes("data_quality: 'road-network-route'") && publicRouting.includes('coordinates'), 'Fallback alternatives must use provider-returned road geometry');
const cityMap = read('src/components/maps/CityMap.jsx');
assert(cityMap.includes('routeOptions') && cityMap.includes('Polyline'), 'Map must render road-network route geometries');
const apiClient = read('src/services/api/client.js');
assert(apiClient.includes('cacheResponse') && apiClient.includes('readApiSnapshot'), 'API client must restore saved read responses during backend outages');
assert(apiClient.includes('DEFAULT_REQUEST_TIMEOUT_MS = 70_000') && apiClient.includes('FALLBACK_GRACE_MS = 40_000') && apiClient.includes('ATTEMPT_TIMEOUT_MS = 9_000') && apiClient.includes('fallbackDeadline') && apiClient.includes('waitForFallbackGrace(requestStartedAt, fallbackGraceMs)') && apiClient.includes("type: 'pending'"), 'Live backend is retried throughout the 40-second window before any saved snapshot is restored');
const dataBanner = read('src/components/shared/DataStatusBanner.jsx');
assert(dataBanner.includes('Showing the latest saved information'), 'Cached response state must be visible and timestamped');
assert(dataBanner.includes('Connection needs attention') && dataBanner.includes("location.pathname === '/authority/aqi-forecast'"), 'Connection copy must stay neutral and the AQI workspace must use its own source status');
assert(dataBanner.includes("detail.type === 'pending'") && dataBanner.includes('latestRequestByPath') && dataBanner.includes('setStatuses') && !dataBanner.includes('readDataStatusEvents'), 'Outage banner must track each endpoint separately and ignore out-of-order responses');
assert(!fs.existsSync(path.join(root, 'src/pages/shared/AqiForecastPage.jsx')), 'The duplicate standalone AQI forecast page must be removed');
const airQualitySource = read('src/pages/citizen/AirQualityPage.jsx');
assert(airQualitySource.includes('loadLocationAirQuality') && airQualitySource.includes('searchPublicPlaces'), 'Combined AQI page must include forecast data and geocoder fallback');
const trafficCss = read('src/pages/citizen/traffic-lab-premium.css');
assert(trafficCss.includes('--ul-panel:#ffffff') && trafficCss.includes('--ul-green:#6e984b') && trafficCss.includes('color-scheme:light') && trafficCss.includes('background:#f4f7f0'), 'Traffic Lab must use the same light-green theme as the app');
const trafficAgent = read('src/pages/authority/TrafficAgentPage.jsx');
assert(app.includes('path="traffic-agent"') && app.includes('<TrafficAgentPage'), 'Traffic Agent must be a separate authority route');
assert(trafficAgent.includes('/traffic-detection/ops-workflow') && trafficAgent.includes('runWorkflow'), 'Separate Traffic Agent page must execute the real operations workflow endpoint');
assert(trafficAgent.includes('api.post') && trafficAgent.includes('!source.preview_only') === false && !trafficAgent.includes('runWorkflow({ automatic: true })'), 'Traffic Agent must wait for an explicit operator request and keep local preview evidence out of its workflow');
assert(!trafficAgent.includes('runWorkflow({ automatic: true })') && !trafficAgent.includes('automatic: true'), 'Traffic Agent must never launch its workflow merely because the page opened');
assert(!trafficAgent.includes('PremiumLoadingScreen') && trafficAgent.includes('InlineLoadingIndicator') && trafficAgent.includes('makeRecoveryPreview') && trafficAgent.includes('preview_only: true') && trafficAgent.includes('setWorkflow(makeRecoveryPreview(source, scenario, cycleSeconds, distanceKm))'), 'Traffic Agent must use in-page action progress and show its calculated result only after a failed workflow request');
assert(trafficAgent.includes('activeToolIndex') && trafficAgent.includes('tools list') && trafficAgent.includes('IN PROGRESS'), 'Traffic Agent must show an active workflow progress indicator without claiming individual steps completed before response');
assert(!trafficAgent.includes('LangGraph + Groq') && !trafficAgent.includes('DETERMINISTIC TOOL RUN'), 'Traffic Agent must avoid exposing implementation stack labels in its operator-facing UI');
assert(trafficAgent.includes('Approve draft') && trafficAgent.includes('physical_dispatch_enabled'), 'Agent must retain operator approval and no physical dispatch safeguards');
assert(trafficAgent.includes('steps confirmed by the analysis') && trafficAgent.includes('calledTools.includes(step.key)'), 'Agent must confirm completed steps from returned analysis rather than the loading animation');
assert(traffic.includes('makeTrafficRecoveryReport') && traffic.includes('preview_only: true') && trafficAgent.includes('!report.preview_only'), 'Traffic Lab recovery output must be marked internally and excluded from the Traffic Agent evidence workflow');
assert(traffic.includes("previewReport ? 'Scene estimate'"), 'Traffic Lab must distinguish a calculated scene estimate from a completed YOLO inference');
assert(traffic.includes('if (requestSent) {') && traffic.includes('setPreviewReport(makeTrafficRecoveryReport(mode, confidence, file.name))'), 'Traffic Lab must create a recovery profile only after an actual analysis request fails');
const trafficAgentCss = read('src/pages/authority/traffic-agent.css');
assert(trafficAgentCss.includes('.ta-hero') && trafficAgentCss.includes('#2f6a49') && trafficAgentCss.includes('@media(max-width:560px)') && trafficAgentCss.includes('.dark .traffic-agent-page'), 'Traffic Agent must have premium responsive light/dark styling without a route-entry loader');
console.log('✓ PNG favicon, multi-route map, Google Maps, carbon cards and outage recovery verified');
const apiSnapshots = read('src/services/apiSnapshot.js');
assert(!apiSnapshots.includes('STATUS_KEY') && apiSnapshots.includes('MAX_API_AGE_MS') && apiSnapshots.includes('MAX_LOCAL_RECORD_AGE_MS'), 'Only data snapshots persist; connection notices are session-scoped and have bounded retention');
assert(apiSnapshots.includes('api-snapshot:v3') && apiSnapshots.includes('MAX_API_AGE_MS = 6 * 60 * 60 * 1000'), 'New release must not reuse old API fallback snapshots and limits their age to six hours');
const airQualityService = read('src/services/airQuality.js');
assert(airQualityService.includes('readApiSnapshot(apiPath)') && airQualityService.includes('savedApiSnapshot?.savedAt'), 'AQI fallback must preserve the original data timestamp');
assert(traffic.includes('compactReport(analyzedReport)') && traffic.includes("reportRestored ? 'Last analysis'") && traffic.includes('reportRestored'), 'Traffic Lab must persist compact historical evidence and clearly label restored reports');
assert(!traffic.includes("setReport(null); setWorkflow(null);"), 'Failed re-analysis must not erase the previous successful traffic report');
assert(layout.includes("to: '/authority/aqi-forecast'"), 'Authority sidebar must expose the AQI Forecast page');
const airQualityPage = read('src/pages/citizen/AirQualityPage.jsx');
assert(airQualityPage.includes('air-aqi-outlook') && airQualityPage.includes('AirQualityTrend'), 'Citizen AQI page must combine current readings and the 24-hour outlook');
assert(citizenLayout.includes("to: '/citizen/aqi-forecast'") && citizenLayout.includes("label: 'AQI forecast'"), 'Citizen navigation must expose a dedicated AQI forecast destination');
assert(app.includes('path="aqi-forecast" element={<AirQualityPage forecastFocus />}'), 'Citizen AQI forecast URL must open its focused forecast workspace');
assert(airQualityPage.includes('autoLoadStarted') && airQualityPage.includes('void search()') && airQualityPage.includes('forecast-first'), 'Citizen forecast must load its default location on entry and prioritize the outlook on the forecast route');
assert(airQualityPage.includes('forecastAverage') && airQualityPage.includes('forecastIntervalLabel') && airQualityPage.includes('forecastCategory(row)'), 'Citizen forecast must show correctly scaled summary metrics and provider-aware time intervals');
const signalUi = read('src/pages/authority/SignalPlansPage.jsx');
const signalApi = readBackend('app/api/signals.py');
const signalService = readBackend('app/services/signal_planning.py');
assert(signalUi.includes('AVAILABLE SCENARIOS') && signalUi.includes('simulateSelected'), 'Digital Twin signal-plan UI must remain in the release');
if (hasBackendSource) assert(signalApi.includes('/signals/plans') && signalService.includes('generate_recommendation'), 'Digital Twin API routes and planning service must remain in the combined release');
const signalMotionSource = read('src/services/trafficSignalMotion.js');
const simulationSceneSource = read('src/pages/authority/TrafficSimulationScene.jsx');
if (hasBackendSource) assert(trafficApi.includes('/simulation/plan-scenario') && trafficApi.includes('apply_signal_plan_to_scenario'), 'Traffic simulation must expose the selected signal-plan what-if endpoint.');
assert(trafficInfo.includes("api.post('/traffic/simulation/plan-scenario'") && trafficInfo.includes('signalPlan={activeSignalPlan || scenarioData.signal_plan}'), 'Traffic simulation must pass the latest applied Digital Twin plan to the queue forecast and animated scene.');
assert(signalMotionSource.includes('nextGreenStart') && signalMotionSource.includes('getVehicleProgress') && read('src/services/traffic3d/engine.js').includes('nextGreenStart') && simulationSceneSource.includes('buildSignalSchedule'), 'Vehicle motion must obey signal timing and stop at red lights rather than animate randomly.');
assert(!read('src/pages/citizen/traffic-simulation.css').includes('traffic-car-s'), 'Random CSS vehicle translation must be removed.');
const placeHook = read('src/hooks/usePlaceSuggestions.js');
assert(placeHook.includes('/routing/suggest') && read('src/components/shared/FloatingAgentWidget.jsx').includes('incident-location-suggestions'), 'Location autocomplete must use the shared public place suggestion service in the incident form.');
for (const page of ['src/pages/citizen/RoutePlannerPage.jsx', 'src/pages/citizen/TransitPage.jsx', 'src/pages/citizen/AirQualityPage.jsx', 'src/pages/citizen/AqiVisionPage.jsx']) assert(read(page).includes('usePlaceSuggestions'), `${page} must provide public place autocomplete while typing.`);
assert(trafficInfo.includes('/routing/suggest'), 'Nearby road discovery must use the shared location suggestion endpoint.');
if (hasBackendSource) assert(trafficApi.includes('overpass-api.de/api/interpreter') && trafficApi.includes('overpass.kumi.systems'), 'Nearby road discovery must use keyless OpenStreetMap road data.');
console.log('✓ Signal planning source files retained');
console.log('✓ Live-first loading, error-only recovery views, route sorting, AQI provenance and workflow navigation verified');
if (!hasBackendSource) console.log('↪ Backend contract checks skipped in standalone frontend package; they run in the combined release.');


// Runtime check: the live server response must win even when a local snapshot exists.
// The saved response is reachable only after a server/transport availability error.
const apiClientSource = read('src/services/api/client.js')
  .replace(/^import .*;\s*/gm, '')
  .replaceAll('import.meta.env.DEV', 'false')
  .replaceAll('import.meta.env.VITE_API_URL', 'undefined')
  .replaceAll('import.meta.env.VITE_API_BASE_URL', 'undefined')
  .replace(/^export /gm, '');
let snapshotReads = 0;
let statusSequence = 0;
const runtimeFactory = new Function('readApiSnapshot', 'storeApiSnapshot', 'publishDataStatus', 'createDataStatusContext', `${apiClientSource}\nreturn { request, ApiError };`);
const runtimeClient = runtimeFactory(
  () => { snapshotReads += 1; return { payload: { source: 'saved-snapshot' }, savedAt: Date.now() }; },
  () => {},
  () => {},
  (routePath) => ({ routePath, requestId: ++statusSequence }),
);
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async () => new Response(JSON.stringify({ source: 'live-backend' }), { status: 200, headers: { 'content-type': 'application/json' } });
  const liveResult = await runtimeClient.request('/healthz');
  assert(liveResult.source === 'live-backend' && snapshotReads === 0, 'Live backend data must be used before any saved fallback is read');

  let wakeAttempts = 0;
  globalThis.fetch = async () => {
    wakeAttempts += 1;
    if (wakeAttempts === 1) return new Response(JSON.stringify({ detail: 'cold start' }), { status: 503, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ source: 'backend-woke-up' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const wakeResult = await runtimeClient.request('/healthz/wake-check', { fallbackGraceMs: 2000 });
  assert(wakeResult.source === 'backend-woke-up' && wakeAttempts === 2 && snapshotReads === 0, 'A backend that recovers during the live-first window must be retried and beat the saved snapshot');

  let graceElapsed = false;
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'warming up' }), { status: 503, headers: { 'content-type': 'application/json' } });
  const graceStart = Date.now();
  const graceResult = await runtimeClient.request('/routing/grace-check', { method: 'POST', body: '{}', cacheResponse: true, fallbackGraceMs: 20 });
  graceElapsed = Date.now() - graceStart >= 20;
  assert(graceResult.source === 'saved-snapshot' && graceElapsed, 'A quick 5xx must wait through the live-first grace window before using a snapshot');
  assert(snapshotReads === 1, 'The grace-window fallback must read one snapshot only after the delay');

  const nonCacheStart = Date.now();
  globalThis.fetch = async () => { throw new Error('offline'); };
  let actionFailedFast = false;
  try { await runtimeClient.request('/agent/analyze', { method: 'POST', body: '{}', fallbackGraceMs: 5000 }); }
  catch (error) { actionFailedFast = error.status === 0 && Date.now() - nonCacheStart < 500; }
  assert(actionFailedFast && snapshotReads === 1, 'Non-cacheable agent/actions must fail fast without showing unrelated saved page snapshots');

  globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'backend unavailable' }), { status: 500, headers: { 'content-type': 'application/json' } });
  const savedResult = await runtimeClient.request('/routing/plan', { method: 'POST', body: '{}', cacheResponse: true, fallbackGraceMs: 0 });
  assert(savedResult.source === 'saved-snapshot' && snapshotReads === 2, 'A saved response must be used after a server error');

  globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'invalid request' }), { status: 422, headers: { 'content-type': 'application/json' } });
  let validationRejected = false;
  try { await runtimeClient.request('/routing/plan', { method: 'POST', body: '{}', cacheResponse: true, fallbackGraceMs: 0 }); }
  catch (error) { validationRejected = error.status === 422; }
  assert(validationRejected && snapshotReads === 2, 'Validation errors must not be hidden by saved fallback data');
} finally {
  globalThis.fetch = originalFetch;
}
console.log('✓ Runtime test confirms live-first API responses and error-only cached fallback');

console.log('--- ALL URBANSAARTHI SMOKE TESTS PASSED ---');
