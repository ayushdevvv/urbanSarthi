import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowUpRight, BatteryCharging, CheckCircle2,
  ClipboardCheck, CloudUpload, Cpu, Crosshair, Gauge, KeyRound, Leaf, MapPinned,
  Navigation, Plus, RadioTower, RefreshCw, Route, School, ShieldCheck, Signal,
  Siren, SlidersHorizontal, Truck, Wifi, WifiOff, Wind, XCircle,
} from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import { api, API_BASE_URL } from '../../services/api/client.js';
import { useApp } from '../../context/AppContext.jsx';
import './monitoring-pages.css';
import './mobile-intelligence.css';

const ROOT = '/mobile-intelligence';
const fmt = (value, digits = 1) => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: digits });
const ago = (value) => {
  if (!value) return 'No telemetry yet';
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  return minutes < 1 ? 'Just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} hr ago` : `${Math.floor(minutes / 1440)} days ago`;
};
const timestamp = (value) => value ? new Date(value).toLocaleString() : '—';
const vehicleLabel = (value) => ({ bus: 'City bus', school_bus: 'School bus', ambulance: 'Ambulance', municipal: 'Municipal vehicle', fleet: 'Fleet vehicle', test_vehicle: 'Prototype vehicle' }[value] || value || 'Vehicle');
const vehicleIcon = (value) => value === 'ambulance' ? Siren : value === 'school_bus' ? School : value === 'municipal' ? Truck : RadioTower;
const tabItems = [
  { id: 'connect', label: 'Connect & send', icon: Wifi },
  { id: 'fleet', label: 'Live fleet', icon: RadioTower },
  { id: 'air', label: 'Air intelligence', icon: Wind },
  { id: 'coverage', label: 'Coverage & assets', icon: Crosshair },
  { id: 'actions', label: 'Interventions', icon: ClipboardCheck },
];

export default function IotNetworkPage() {
  const { notify } = useApp();
  const [activeTab, setActiveTab] = useState('connect');
  const [loading, setLoading] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [connectionCheck, setConnectionCheck] = useState(null);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [overview, setOverview] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [heatmap, setHeatmap] = useState([]);
  const [hotspots, setHotspots] = useState([]);
  const [coverage, setCoverage] = useState(null);
  const [assets, setAssets] = useState([]);
  const [interventions, setInterventions] = useState([]);
  const [adminKey, setAdminKey] = useState('');
  const [provisioning, setProvisioning] = useState(false);
  const [provisioned, setProvisioned] = useState(null);
  const [assetSaving, setAssetSaving] = useState(false);
  const [calibrationDevice, setCalibrationDevice] = useState(null);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrationForm, setCalibrationForm] = useState({ calibration_status: 'collocated', pm25_slope: '1', pm25_offset: '0', pm10_slope: '1', pm10_offset: '0', calibration_note: '' });
  const [evaluating, setEvaluating] = useState(false);
  const [updatingTask, setUpdatingTask] = useState(null);
  const [showProvisionForm, setShowProvisionForm] = useState(false);
  const [showAssetForm, setShowAssetForm] = useState(false);
  const [fleetForm, setFleetForm] = useState({ device_id: 'US_BUS_001', vehicle_id: 'BUS_001', vehicle_type: 'bus', display_name: 'UrbanSaarthi mobile air node', sensor_model: 'PMS5003', sampling_interval_seconds: 5 });
  const [assetForm, setAssetForm] = useState({ name: '', asset_type: 'school', latitude: '26.8467', longitude: '80.9462', radius_m: 300 });
  const [coverageBounds, setCoverageBounds] = useState({ min_latitude: '26.75', min_longitude: '80.85', max_latitude: '26.95', max_longitude: '81.05' });
  const coverageBoundsRef = useRef(coverageBounds);
  coverageBoundsRef.current = coverageBounds;
  const [coverageLoading, setCoverageLoading] = useState(false);
  const [taskFilter, setTaskFilter] = useState('open');

  const refresh = useCallback(async () => {
    setLoading(true);
    setRefreshError('');
    const bounds = new URLSearchParams({
      min_latitude: coverageBoundsRef.current.min_latitude,
      min_longitude: coverageBoundsRef.current.min_longitude,
      max_latitude: coverageBoundsRef.current.max_latitude,
      max_longitude: coverageBoundsRef.current.max_longitude,
      hours: '24',
      gap_limit: '250',
    });
    const calls = await Promise.allSettled([
      api.get(`${ROOT}/overview`),
      api.get(`${ROOT}/vehicles`),
      api.get(`${ROOT}/heatmap?hours=6&limit=3000`),
      api.get(`${ROOT}/hotspots?hours=24&min_samples=3&limit=30`),
      api.get(`${ROOT}/coverage?${bounds}`),
      api.get(`${ROOT}/assets/impact?hours=24`),
      api.get(`${ROOT}/interventions?status=all&limit=100`),
    ]);
    const [summary, fleet, cells, hotspotData, coverageData, assetData, taskData] = calls;
    const failed = calls.filter((item) => item.status === 'rejected');
    if (summary.status === 'fulfilled') setOverview(summary.value);
    if (fleet.status === 'fulfilled') setVehicles(fleet.value?.vehicles || []);
    if (cells.status === 'fulfilled') setHeatmap(cells.value?.cells || []);
    if (hotspotData.status === 'fulfilled') setHotspots(hotspotData.value?.items || []);
    if (coverageData.status === 'fulfilled') setCoverage(coverageData.value);
    if (assetData.status === 'fulfilled') setAssets(assetData.value?.assets || []);
    if (taskData.status === 'fulfilled') setInterventions(taskData.value?.items || []);
    if (failed.length === calls.length) setRefreshError('The mobile intelligence API could not be reached. Check the configured API URL and database migration status.');
    else if (failed.length) setRefreshError(`${failed.length} intelligence feed${failed.length === 1 ? '' : 's'} could not refresh. Available live feeds are still shown.`);
    setLoading(false);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const fleetStats = overview?.fleet || {};
  const environmentStats = overview?.environment || {};
  const operationStats = overview?.operations || {};
  const activeVehicles = vehicles.filter((item) => item.status === 'online');
  const mapVehicles = vehicles.filter((item) => item.location?.latitude != null && item.location?.longitude != null);
  const heatMarkers = heatmap.slice(0, 120).filter((item) => item.center?.latitude != null).map((item) => ({
    id: item.cell_id, lat: item.center.latitude, lng: item.center.longitude,
    title: `${fmt(item.pm25_mean_ugm3)} µg/m³ PM2.5`,
    description: `${item.sample_count} samples · ${item.freshness} · ${item.device_count} device(s)`, kind: 'critical',
  }));
  const fleetMarkers = mapVehicles.map((item) => ({
    id: item.device_id, lat: item.location.latitude, lng: item.location.longitude,
    title: item.display_name || item.vehicle_id,
    description: `${item.status.toUpperCase()} · PM2.5 ${fmt(item.latest_reading?.pm25_ugm3)} µg/m³ · PM10 ${fmt(item.latest_reading?.pm10_ugm3)} µg/m³ · ${fmt(item.latest_reading?.speed_kmph, 0)} km/h · RSSI ${fmt(item.signal_rssi, 0)} dBm`,
    kind: item.status === 'offline' ? 'critical' : item.vehicle_type === 'ambulance' ? 'critical' : 'normal',
  }));
  const visibleTasks = useMemo(() => interventions.filter((item) => taskFilter === 'all' || item.status === taskFilter), [interventions, taskFilter]);

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); notify('Copied to clipboard.'); }
    catch { notify('Clipboard access is unavailable in this browser.'); }
  }

  async function provisionDevice(event) {
    event.preventDefault();
    if (!adminKey.trim()) { notify('Enter the IoT admin key configured on the backend.'); return; }
    setProvisioning(true);
    try {
      const payload = { ...fleetForm, sampling_interval_seconds: Number(fleetForm.sampling_interval_seconds), calibration_status: 'uncalibrated' };
      const result = await api.post(`${ROOT}/devices/provision`, payload, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      setProvisioned(result.credentials);
      setShowProvisionForm(false);
      setActiveTab('connect');
      notify('Device registered. Copy the one-time claim code and enter it in the device setup portal.');
      await refresh();
    } catch (error) { notify(error.message || 'Device provisioning failed.'); }
    finally { setProvisioning(false); }
  }

  async function createAsset(event) {
    event.preventDefault();
    if (!adminKey.trim()) { notify('Enter the IoT admin key configured on the backend.'); return; }
    setAssetSaving(true);
    try {
      await api.post(`${ROOT}/assets`, { ...assetForm, latitude: Number(assetForm.latitude), longitude: Number(assetForm.longitude), radius_m: Number(assetForm.radius_m) }, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      setShowAssetForm(false);
      setAssetForm((current) => ({ ...current, name: '' }));
      notify('Sensitive location registered. Its mobile exposure will appear after nearby telemetry is received.');
      await refresh();
    } catch (error) { notify(error.message || 'Could not register this location.'); }
    finally { setAssetSaving(false); }
  }

  function openCalibration(item) {
    setCalibrationDevice(item);
    setCalibrationForm({ calibration_status: item.calibration_status === 'reference_calibrated' ? 'reference_calibrated' : 'collocated', pm25_slope: '1', pm25_offset: '0', pm10_slope: '1', pm10_offset: '0', calibration_note: '' });
  }

  async function saveCalibration(event) {
    event.preventDefault();
    if (!adminKey.trim()) { notify('Enter the IoT admin key configured on the backend.'); return; }
    setCalibrating(true);
    try {
      await api.patch(`${ROOT}/devices/${encodeURIComponent(calibrationDevice.device_id)}/calibration`, { ...calibrationForm, pm25_slope: Number(calibrationForm.pm25_slope), pm25_offset: Number(calibrationForm.pm25_offset), pm10_slope: Number(calibrationForm.pm10_slope), pm10_offset: Number(calibrationForm.pm10_offset) }, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      notify('Calibration profile saved. New incoming readings will use these correction factors.');
      setCalibrationDevice(null);
      await refresh();
    } catch (error) { notify(error.message || 'Could not update calibration.'); }
    finally { setCalibrating(false); }
  }

  async function runInterventionEvaluation() {
    if (!adminKey.trim()) { notify('Enter the IoT admin key before evaluating interventions.'); return; }
    setEvaluating(true);
    try {
      const result = await api.post(`${ROOT}/interventions/evaluate?days=7`, undefined, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      notify(`${result.interventions_created_or_updated || 0} intervention task(s) created or updated.`);
      await refresh();
    } catch (error) { notify(error.message || 'Intervention evaluation failed.'); }
    finally { setEvaluating(false); }
  }

  async function updateTask(task, status) {
    if (!adminKey.trim()) { notify('Enter the IoT admin key before updating intervention tasks.'); return; }
    setUpdatingTask(task.id);
    try {
      await api.patch(`${ROOT}/interventions/${task.id}`, { status }, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      notify(`Task marked ${status}.`);
      await refresh();
    } catch (error) { notify(error.message || 'Could not update intervention.'); }
    finally { setUpdatingTask(null); }
  }

  async function refreshCoverage() {
    setCoverageLoading(true);
    try {
      const q = new URLSearchParams({ ...coverageBounds, hours: '24', gap_limit: '250' });
      const result = await api.get(`${ROOT}/coverage?${q}`);
      setCoverage(result);
      notify('Coverage plan refreshed.');
    } catch (error) { notify(error.message || 'Coverage plan could not be refreshed.'); }
    finally { setCoverageLoading(false); }
  }

  async function checkConnection() {
    setCheckingConnection(true);
    try {
      const result = await api.get(`${ROOT}/overview`, { timeoutMs: 12000, fallbackGraceMs: 0 });
      setConnectionCheck({ ok: true, checkedAt: new Date().toISOString(), registered: result?.fleet?.registered || 0, online: result?.fleet?.online || 0 });
      await refresh();
      notify('UrbanSaarthi API is reachable. Fleet and telemetry feeds refreshed.');
    } catch (error) {
      setConnectionCheck({ ok: false, checkedAt: new Date().toISOString(), message: error.message || 'The API could not be reached.' });
      notify('API check failed. Verify the Lightsail URL and deployment health.');
    } finally {
      setCheckingConnection(false);
    }
  }

  const firmwareUrl = '/esp32_mobile_node.ino';
  const apiEndpoint = `${API_BASE_URL}${ROOT}/telemetry/batch`;
  return <main className="monitor-page mobile-intelligence-page">
    <PageIntro eyebrow="FIELD NETWORK / MOBILE ENVIRONMENTAL INTELLIGENCE" title="Mobile sensor network" description="Turn moving vehicles into a distributed air-quality sensing layer. Inspect fleet telemetry, discover local hotspots, close monitoring gaps and convert repeated evidence into operational tasks." action={<button className="monitor-button" onClick={refresh} disabled={loading}><RefreshCw size={14} className={loading ? 'monitor-spin' : ''}/>{loading ? 'Refreshing' : 'Refresh intelligence'}</button>} />

    {refreshError && <div className="monitor-alert mobile-api-alert"><AlertTriangle size={15}/><span>{refreshError}</span></div>}

    <section className="mobile-network-hero">
      <div className="mobile-network-copy">
        <span className="monitor-overline"><RadioTower size={14}/> URBANSARTHI / MOBILE INTELLIGENCE</span>
        <h2>Measure the city<br/><em>while it moves.</em></h2>
        <p>Each ESP32 node records geotagged PM2.5 and PM10 samples, batches them securely, and keeps collecting when the network drops. The platform converts those observations into exposure comparisons, coverage priorities and field actions.</p>
        <div className="mobile-hero-meta">
          <span><i className="status-pulse"/> {fleetStats.online || 0} nodes reporting</span>
          <span><ShieldCheck size={14}/> Per-device credentials</span>
          <span><CloudUpload size={14}/> Offline backfill supported</span>
        </div>
      </div>
      <div className="mobile-network-orbit" aria-hidden="true">
        <div className="mobile-orbit-core"><RadioTower size={30}/><b>FIELD<br/>NETWORK</b></div>
        <span className="mobile-orbit-node node-1"><Truck size={15}/></span><span className="mobile-orbit-node node-2"><School size={15}/></span><span className="mobile-orbit-node node-3"><Siren size={15}/></span>
        <i className="orbit-ring ring-a"/><i className="orbit-ring ring-b"/><i className="orbit-ring ring-c"/>
      </div>
    </section>

    <section className="mobile-intelligence-kpis">
      <article><span className="mobile-kpi-icon green"><RadioTower size={17}/></span><small>Registered nodes</small><strong>{fmt(fleetStats.registered, 0)}</strong><em>{fmt(fleetStats.online, 0)} online · {fmt(fleetStats.offline, 0)} offline</em></article>
      <article><span className="mobile-kpi-icon blue"><Activity size={17}/></span><small>Samples · last 24h</small><strong>{fmt(environmentStats.observations_24h, 0)}</strong><em>Accepted and quality-screened readings</em></article>
      <article><span className="mobile-kpi-icon amber"><MapPinned size={17}/></span><small>Observed grid cells</small><strong>{fmt(environmentStats.observed_grid_cells_24h, 0)}</strong><em>Approx. 100 m measured grid cells</em></article>
      <article><span className="mobile-kpi-icon rose"><ClipboardCheck size={17}/></span><small>Open interventions</small><strong>{fmt(operationStats.open_interventions, 0)}</strong><em>Operator review tasks, not auto-dispatch</em></article>
    </section>

    <nav className="mobile-intelligence-tabs" aria-label="Mobile intelligence sections">
      {tabItems.map(({ id, label, icon: Icon }) => <button key={id} className={activeTab === id ? 'active' : ''} onClick={() => setActiveTab(id)}><Icon size={15}/>{label}{id === 'actions' && operationStats.open_interventions > 0 && <i>{operationStats.open_interventions}</i>}</button>)}
    </nav>

    {activeTab === 'connect' && <section className="mobile-tab-content mobile-connect-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">DEVICE ONBOARDING / TELEMETRY</span><h3>Connect a node and start sending data</h3><p>Authority registers the hardware once. The device owner only joins its setup Wi-Fi and enters their own Wi-Fi credentials plus the one-time claim code.</p></div><button className="monitor-primary" onClick={() => { setActiveTab('fleet'); setShowProvisionForm(true); }}><Plus size={15}/> Register a device</button></div>
            {provisioned && <section className="mobile-credential-reveal"><div><CheckCircle2 size={19}/><div><b>One-time device claim code</b><span>This is entered in the ESP32 setup portal together with the owner's Wi-Fi details. The ESP32 creates and stores its own private device key.</span></div></div><div className="mobile-claim-meta"><span><small>DEVICE ID</small><b>{provisioned.device_id}</b></span><span><small>SETUP WI-FI</small><b>{provisioned.setup_ap_ssid}</b></span><span><small>EXPIRES</small><b>{timestamp(provisioned.claim_expires_at)}</b></span></div><div className="mobile-secret-row"><code>{provisioned.claim_code}</code><button className="monitor-button" onClick={() => copy(provisioned.claim_code)}>Copy claim code</button><button className="monitor-icon-button" aria-label="Dismiss claim code" onClick={() => setProvisioned(null)}><XCircle size={17}/></button></div><p className="mobile-claim-warning">Copy it now. The backend stores only its hash and does not show the claim code again.</p></section>}
      <section className="mobile-connect-steps">
        <article><span>01</span><div><b>Register at Authority</b><p>Use the server-only IoT admin key to create a device record and generate its one-time claim code.</p></div></article>
        <article><span>02</span><div><b>Flash firmware once</b><p>The hardware integrator sets the device ID, unique setup Wi-Fi password and HTTPS API URL. The owner never needs the source code.</p></div></article>
        <article><span>03</span><div><b>Owner joins device Wi-Fi</b><p>Connect to <strong>UrbanSaarthi-XXXXXX</strong>, open <strong>http://192.168.4.1</strong>, then enter home Wi-Fi SSID/password and the claim code.</p></div></article>
        <article><span>04</span><div><b>Watch real telemetry arrive</b><p>The ESP32 samples every 5 seconds, uploads batches over HTTPS, and stores unsent readings locally until the internet returns.</p></div></article>
      </section>
      <section className="monitor-panel mobile-connect-status"><div className="monitor-panel-heading"><div><span className="monitor-kicker">BACKEND CONNECTION</span><h3>Check the telemetry API</h3><p>Checks the real mobile-intelligence endpoint. It does not inject fake readings into production routes.</p></div><button className="monitor-primary" onClick={checkConnection} disabled={checkingConnection}><RefreshCw size={14} className={checkingConnection ? 'monitor-spin' : ''}/>{checkingConnection ? 'Checking…' : 'Test API connection'}</button></div>
        <div className="mobile-protocol-url"><span>POST</span><code>{apiEndpoint}</code><button onClick={() => copy(apiEndpoint)}>Copy endpoint</button></div>
        {connectionCheck && <div className={`mobile-connection-result ${connectionCheck.ok ? 'success' : 'error'}`}><span>{connectionCheck.ok ? 'API reachable' : 'API unavailable'}</span><b>{connectionCheck.ok ? `${connectionCheck.online} online · ${connectionCheck.registered} registered` : connectionCheck.message}</b><small>Checked {timestamp(connectionCheck.checkedAt)}</small></div>}
      </section>
      <section className="monitor-panel mobile-connect-status"><div className="monitor-panel-heading"><div><span className="monitor-kicker">WHAT THE OWNER ENTERS</span><h3>Simple Wi-Fi setup</h3><p>The device's local portal is separate from the authority dashboard.</p></div><Wifi size={20}/></div>
        <div className="mobile-owner-setup"><div><small>DEVICE NETWORK</small><b>UrbanSaarthi-XXXXXX</b></div><div><small>LOCAL SETUP PAGE</small><b>http://192.168.4.1</b></div><div><small>OWNER INPUTS</small><b>Wi-Fi name · Wi-Fi password · claim code</b></div></div>
      </section>
      <section className="monitor-panel mobile-connect-status"><div className="monitor-panel-heading"><div><span className="monitor-kicker">LATEST FIELD ACTIVITY</span><h3>Devices reporting now</h3><p>Only readings received from enrolled devices are shown here.</p></div><button className="monitor-button" onClick={refresh} disabled={loading}><RefreshCw size={14}/>{loading ? 'Refreshing…' : 'Refresh data'}</button></div>
        <div className="mobile-connect-activity"><strong>{activeVehicles.length} online</strong><span>{vehicles.length - activeVehicles.length} offline · {fmt(environmentStats.observations_24h, 0)} accepted readings in the last 24 hours</span>{vehicles.length > 0 && <button className="text-action" onClick={() => setActiveTab('fleet')}>Open live fleet <ArrowUpRight size={13}/></button>}</div>
      </section>
      <div className="mobile-intelligence-footnote"><ShieldCheck size={15}/><span>No shared master API key is placed on public devices. Each ESP32 enrols with a one-time claim code and thereafter sends telemetry using its own device credential.</span></div>
    </section>}

    {activeTab === 'fleet' && <section className="mobile-tab-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">LIVE FLEET MONITOR</span><h3>Vehicles on the network</h3><p>Latest position and sensor state from registered mobile nodes.</p></div><button className="monitor-primary" onClick={() => setShowProvisionForm(!showProvisionForm)}><Plus size={14}/> Register device</button></div>
      {showProvisionForm && <section className="monitor-panel mobile-form-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">SECURE PROVISIONING</span><h3>Register a new sensor node</h3><p>The admin key stays in this browser session and is sent only as a request header. Never put it in firmware or Vercel environment variables.</p></div><KeyRound size={20}/></div>
        <form className="mobile-form-grid" onSubmit={provisionDevice}>
          <label className="span-2">Backend IoT admin key<input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} placeholder="IOT_ADMIN_KEY configured on the backend" autoComplete="off" required/></label>
          <label>Device ID<input value={fleetForm.device_id} onChange={(e) => setFleetForm({ ...fleetForm, device_id: e.target.value })} required/></label>
          <label>Vehicle ID<input value={fleetForm.vehicle_id} onChange={(e) => setFleetForm({ ...fleetForm, vehicle_id: e.target.value })} required/></label>
          <label>Vehicle type<select value={fleetForm.vehicle_type} onChange={(e) => setFleetForm({ ...fleetForm, vehicle_type: e.target.value })}><option value="bus">City bus</option><option value="school_bus">School bus</option><option value="ambulance">Ambulance</option><option value="municipal">Municipal vehicle</option><option value="fleet">Delivery / fleet vehicle</option><option value="test_vehicle">Prototype vehicle</option></select></label>
          <label>Sensor model<input value={fleetForm.sensor_model} onChange={(e) => setFleetForm({ ...fleetForm, sensor_model: e.target.value })}/></label>
          <label>Sampling interval · seconds<input type="number" min="1" max="300" value={fleetForm.sampling_interval_seconds} onChange={(e) => setFleetForm({ ...fleetForm, sampling_interval_seconds: e.target.value })}/></label>
          <label className="span-2">Display name<input value={fleetForm.display_name} onChange={(e) => setFleetForm({ ...fleetForm, display_name: e.target.value })}/></label>
          <div className="span-2 mobile-form-actions"><button type="button" className="monitor-button" onClick={() => setShowProvisionForm(false)}>Cancel</button><button className="monitor-primary" type="submit" disabled={provisioning}>{provisioning ? 'Provisioning…' : 'Provision device'}</button></div>
        </form>
      </section>}

      <div className="mobile-fleet-grid">
        <section className="monitor-panel mobile-map-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">LIVE VEHICLE MAP</span><h3>Last known sensor positions</h3><p>Only devices with a valid coordinate fix are plotted.</p></div><span className="monitor-live-badge">{mapVehicles.length} positioned</span></div>
          {mapVehicles.length ? <CityMap city="Lucknow" markers={fleetMarkers} zoom={12} className="mobile-fleet-map"/> : <div className="mobile-empty-map"><MapPinned size={23}/><b>No live vehicle positions yet</b><span>Once the ESP32 uploads its first valid GPS batch, its latest location will appear here.</span></div>}
        </section>
        <section className="monitor-panel mobile-vehicle-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">DEVICE REGISTRY</span><h3>Node status</h3><p>{vehicles.length} registered device(s)</p></div><span className="mobile-mini-status"><i/> API linked</span></div>
          {vehicles.length ? <div className="mobile-vehicle-list">{vehicles.map((item) => {
            const Icon = vehicleIcon(item.vehicle_type);
            const reading = item.latest_reading || {};
            const locationText = item.location ? `${Number(item.location.latitude).toFixed(5)}, ${Number(item.location.longitude).toFixed(5)}` : 'GPS fix not available';
            return <article className="mobile-vehicle-card" key={item.device_id}>
              <header><span className={`mobile-vehicle-icon ${item.status}`}><Icon size={19}/></span><div className="mobile-vehicle-meta"><b>{item.display_name || item.device_id}</b><small>{item.device_id} · {vehicleLabel(item.vehicle_type)} · {item.vehicle_id}</small><small>{item.sensor_model || 'Sensor not specified'} · FW {item.firmware_version || 'not reported'}</small></div><div className="mobile-vehicle-state"><em className={item.status}>{item.status}</em><small>{ago(item.last_telemetry_at || item.last_seen_at)}</small></div></header>
              <div className="mobile-vehicle-readings">
                <div className="primary-reading"><small>PM2.5</small><strong>{fmt(reading.pm25_ugm3)}</strong><span>µg/m³</span></div>
                <div className="primary-reading"><small>PM10</small><strong>{fmt(reading.pm10_ugm3)}</strong><span>µg/m³</span></div>
                <div><small>Speed</small><b>{reading.speed_kmph == null ? '—' : `${fmt(reading.speed_kmph)} km/h`}</b></div>
                <div><small>Temperature</small><b>{reading.temperature_c == null ? '—' : `${fmt(reading.temperature_c)} °C`}</b></div>
                <div><small>Humidity</small><b>{reading.humidity_percent == null ? '—' : `${fmt(reading.humidity_percent)}%`}</b></div>
                <div><small>Battery</small><b>{item.battery_voltage == null ? '—' : `${fmt(item.battery_voltage, 2)} V`}</b></div>
                <div><small>Wi-Fi RSSI</small><b>{item.signal_rssi == null ? '—' : `${fmt(item.signal_rssi, 0)} dBm`}</b></div>
                <div><small>Sample quality</small><b>{reading.quality_score == null ? '—' : `${fmt(reading.quality_score, 0)}/100`}</b></div>
              </div>
              <footer><span><MapPinned size={13}/> {locationText}</span><span>Sequence {reading.sequence_number ?? '—'} · {timestamp(reading.observed_at || item.last_telemetry_at)}</span><span>Calibration: {String(item.calibration_status || 'uncalibrated').replaceAll('_', ' ')}</span><button type="button" className="mobile-calibrate-link" onClick={() => openCalibration(item)}>Calibration settings</button></footer>
              {reading.quality_flags?.length > 0 && <div className="mobile-reading-flags"><AlertTriangle size={13}/>{reading.quality_flags.join(' · ')}</div>}
            </article>;
          })}</div> : <div className="mobile-empty-state"><RadioTower size={21}/><b>No devices registered</b><span>Register your first ESP32 node to receive authenticated telemetry.</span></div>}
        </section>
      </div>
      {calibrationDevice && <section className="monitor-panel mobile-calibration-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">SENSOR QUALITY / CALIBRATION</span><h3>Calibrate {calibrationDevice.device_id}</h3><p>Apply reference co-location correction factors to future readings. Historical observations are not rewritten.</p></div><button type="button" className="monitor-icon-button" onClick={() => setCalibrationDevice(null)} aria-label="Close calibration form"><XCircle size={16}/></button></div><form className="mobile-form-grid" onSubmit={saveCalibration}><label className="span-2">Backend IoT admin key<input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} autoComplete="off" required/></label><label>Calibration status<select value={calibrationForm.calibration_status} onChange={(e) => setCalibrationForm({ ...calibrationForm, calibration_status: e.target.value })}><option value="uncalibrated">Uncalibrated</option><option value="collocated">Co-located</option><option value="reference_calibrated">Reference calibrated</option></select></label><label>PM2.5 slope<input type="number" min="0.1" max="5" step="0.001" value={calibrationForm.pm25_slope} onChange={(e) => setCalibrationForm({ ...calibrationForm, pm25_slope: e.target.value })}/></label><label>PM2.5 offset · µg/m³<input type="number" min="-100" max="100" step="0.1" value={calibrationForm.pm25_offset} onChange={(e) => setCalibrationForm({ ...calibrationForm, pm25_offset: e.target.value })}/></label><label>PM10 slope<input type="number" min="0.1" max="5" step="0.001" value={calibrationForm.pm10_slope} onChange={(e) => setCalibrationForm({ ...calibrationForm, pm10_slope: e.target.value })}/></label><label>PM10 offset · µg/m³<input type="number" min="-100" max="100" step="0.1" value={calibrationForm.pm10_offset} onChange={(e) => setCalibrationForm({ ...calibrationForm, pm10_offset: e.target.value })}/></label><label className="span-2">Calibration note<input value={calibrationForm.calibration_note} onChange={(e) => setCalibrationForm({ ...calibrationForm, calibration_note: e.target.value })} minLength="3" maxLength="1000" required placeholder="Reference station, date and method"/></label><div className="span-2 mobile-form-actions"><button type="button" className="monitor-button" onClick={() => setCalibrationDevice(null)}>Cancel</button><button className="monitor-primary" disabled={calibrating}>{calibrating ? 'Saving calibration…' : 'Save calibration'}</button></div></form></section>}
      <section className="monitor-panel mobile-device-protocol"><div className="monitor-panel-heading"><div><span className="monitor-kicker">DEVICE INTEGRATION</span><h3>ESP32 telemetry protocol</h3><p>HTTPS batch upload · 5-second local sampling · Wi-Fi prototype, 4G ready.</p></div><a className="monitor-button" href={firmwareUrl} download><ArrowDownToLine size={14}/> Firmware sketch</a></div>
        <div className="mobile-protocol-url"><span>POST</span><code>{apiEndpoint}</code><button onClick={() => copy(apiEndpoint)}>Copy endpoint</button></div>
        <div className="mobile-protocol-grid"><div><small>AUTH HEADERS</small><code>X-Device-ID</code><code>X-Device-Key</code></div><div><small>BATCH BODY</small><code>firmware_version</code><code>batch_id</code><code>readings[]</code></div><div><small>READING FIELDS</small><code>sequence_number</code><code>observed_at · latitude · longitude</code><code>pm25 · pm10 · speed_kmph</code></div></div>
        <div className="mobile-soft-note"><ShieldCheck size={15}/><span>Device secrets are hashed at rest. Sequence numbers suppress duplicate retries; queued samples can be backfilled after connectivity returns. Use HTTPS for any public deployment.</span></div>
      </section>
    </section>}

    {activeTab === 'air' && <section className="mobile-tab-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">MOBILE MEASUREMENTS</span><h3>Local pollution intelligence</h3><p>Recent vehicle observations aggregated into geographic cells. Values are particulate concentrations, not official CPCB AQI.</p></div><span className="mobile-unit-pill">PM2.5 · µg/m³</span></div>
      <div className="mobile-air-grid"><section className="monitor-panel mobile-map-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">MEASURED GRID</span><h3>Where vehicles have sampled</h3><p>High measured PM2.5 cells are listed first.</p></div><span className="monitor-live-badge">{heatmap.length} cells</span></div>
        {heatMarkers.length ? <CityMap city="Lucknow" markers={heatMarkers} zoom={12} className="mobile-air-map"/> : <div className="mobile-empty-map"><Wind size={23}/><b>Waiting for mobile observations</b><span>Heat cells appear after accepted readings are aggregated into 15-minute windows.</span></div>}
        <div className="mobile-map-note"><AlertTriangle size={14}/> Blank map areas mean not recently monitored. They must never be interpreted as clean air.</div>
      </section>
      <section className="monitor-panel mobile-hotspot-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">HOTSPOT SCREENING</span><h3>Priority pollution cells</h3><p>Threshold and local-spike screening from recent mobile samples.</p></div><span className="mobile-alert-count">{hotspots.filter((item) => item.hotspot).length} flagged</span></div>
        {hotspots.length ? <div className="mobile-hotspot-list">{hotspots.slice(0, 12).map((item) => <article key={item.cell_id} className="mobile-hotspot-row"><span className={`hotspot-severity ${item.hotspot ? 'flagged' : ''}`}><Wind size={15}/></span><div><b>{item.hotspot ? 'Priority cell' : 'Comparison cell'}</b><small>{item.cell_id} · {item.sample_count} samples · {ago(item.latest_observation_at)}</small><small>{item.signal?.replaceAll('_', ' ')}</small></div><div className="mobile-hotspot-value"><strong>{fmt(item.pm25_mean_ugm3)}</strong><small>µg/m³</small></div></article>)}</div> : <div className="mobile-empty-state"><Activity size={21}/><b>No hotspot evidence yet</b><span>At least three quality-screened samples are required for a cell to be considered.</span></div>}
      </section></div>
      <div className="mobile-intelligence-footnote"><ShieldCheck size={15}/><span>Sensor PM2.5/PM10 are raw or calibrated concentration values. These screening flags are operational investigation leads only. They are not official AQI categories, legal exceedances, medical advice or regulatory findings.</span></div>
    </section>}

    {activeTab === 'coverage' && <section className="mobile-tab-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">SENSING COVERAGE / PROTECTED LOCATIONS</span><h3>Where should the next vehicle go?</h3><p>Find unobserved cells, prioritize gaps near schools and hospitals, and review measured exposure around registered sensitive assets.</p></div><button className="monitor-button" onClick={refreshCoverage} disabled={coverageLoading}><Crosshair size={14}/>{coverageLoading ? 'Checking' : 'Recalculate coverage'}</button></div>
      <section className="monitor-panel mobile-coverage-controls"><div className="monitor-panel-heading"><div><span className="monitor-kicker">AREA OF INTEREST</span><h3>Coverage planning bounds</h3><p>Default bounds are a Lucknow prototype area. Edit them for your pilot zone.</p></div><SlidersHorizontal size={18}/></div>
        <div className="mobile-bounds-grid">{[['min_latitude','South latitude'],['min_longitude','West longitude'],['max_latitude','North latitude'],['max_longitude','East longitude']].map(([key, label]) => <label key={key}>{label}<input value={coverageBounds[key]} type="number" step="any" onChange={(e) => setCoverageBounds({ ...coverageBounds, [key]: e.target.value })}/></label>)}</div>
        <div className="mobile-coverage-summary">{coverage ? <><b>{fmt(coverage.coverage_percent, 1)}% observed</b><span>{fmt(coverage.covered_cells_in_area, 0)} of {fmt(coverage.expected_cells_in_area, 0)} grid cells sampled in the last 24 hours · {fmt(coverage.total_unobserved_cells, 0)} gaps · {fmt(coverage.online_sensor_vehicles, 0)} online sensor vehicles</span></> : <span>Coverage metrics are unavailable until the API responds.</span>}</div>
      </section>
      <div className="mobile-asset-grid">
        <section className="monitor-panel mobile-coverage-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">COVERAGE PRIORITIES</span><h3>Unobserved cells to cover</h3><p>Higher priority is given to gaps within 1 km of a registered sensitive asset.</p></div><span className="mobile-alert-count">{coverage?.unobserved_cells?.length || 0} gaps shown</span></div>
          {coverage?.unobserved_cells?.length ? <div className="mobile-gap-list">{coverage.unobserved_cells.slice(0, 14).map((gap) => <article key={gap.cell_id}><span className={gap.priority === 'high_near_sensitive_asset' ? 'gap-priority high' : 'gap-priority'}><Crosshair size={14}/></span><div><b>{gap.priority === 'high_near_sensitive_asset' ? 'Near a sensitive location' : 'Monitoring gap'}</b><small>{gap.cell_id} · {gap.nearest_sensitive_asset?.name || 'No registered school / hospital nearby'}</small><small>{gap.recommended_vehicle_id ? `Suggested node: ${gap.recommended_vehicle_id} · ${fmt(gap.nearest_online_vehicle?.distance_m)} m away` : 'No online sensor vehicle currently nearby'}</small></div><span className="gap-action-label">{gap.recommended_vehicle_id ? 'Suggested' : 'Unassigned'}</span></article>)}</div> : <div className="mobile-empty-state"><CheckCircle2 size={21}/><b>No coverage gaps returned</b><span>Adjust the bounds or wait for vehicle telemetry to cover this area.</span></div>}
        </section>
        <section className="monitor-panel mobile-assets-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">SENSITIVE ASSETS</span><h3>Schools, hospitals & public spaces</h3><p>Exposure screening based on nearby mobile observations.</p></div><button className="monitor-button" onClick={() => setShowAssetForm(!showAssetForm)}><Plus size={13}/> Add location</button></div>
          {showAssetForm && <form className="mobile-form-grid compact" onSubmit={createAsset}><label className="span-2">IoT admin key<input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} autoComplete="off" required/></label><label className="span-2">Location name<input value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} required placeholder="e.g. Government Inter College"/></label><label>Type<select value={assetForm.asset_type} onChange={(e) => setAssetForm({ ...assetForm, asset_type: e.target.value })}><option value="school">School</option><option value="hospital">Hospital</option><option value="eldercare">Eldercare</option><option value="transit_hub">Transit hub</option><option value="public_space">Public space</option></select></label><label>Radius · metres<input type="number" min="50" max="3000" value={assetForm.radius_m} onChange={(e) => setAssetForm({ ...assetForm, radius_m: e.target.value })}/></label><label>Latitude<input type="number" step="any" value={assetForm.latitude} onChange={(e) => setAssetForm({ ...assetForm, latitude: e.target.value })}/></label><label>Longitude<input type="number" step="any" value={assetForm.longitude} onChange={(e) => setAssetForm({ ...assetForm, longitude: e.target.value })}/></label><div className="span-2 mobile-form-actions"><button type="button" className="monitor-button" onClick={() => setShowAssetForm(false)}>Cancel</button><button className="monitor-primary" disabled={assetSaving}>{assetSaving ? 'Saving…' : 'Register location'}</button></div></form>}
          {assets.length ? <div className="mobile-asset-list">{assets.map((row) => { const air = row.air_quality || {}; return <article key={row.asset.public_id}><span className="mobile-asset-icon">{row.asset.asset_type === 'school' ? <School size={16}/> : row.asset.asset_type === 'hospital' ? <Siren size={16}/> : <MapPinned size={16}/>}</span><div><b>{row.asset.name}</b><small>{row.asset.asset_type.replaceAll('_', ' ')} · {air.observations || 0} nearby samples</small><small>{air.status === 'no_recent_mobile_observation' ? 'No recent mobile observation' : `Latest: ${ago(air.latest_observation_at)} · ${fmt(air.reference_calibrated_share_percent, 0)}% reference calibrated`}</small></div><strong>{fmt(air.average_pm25_ugm3)}<small> µg/m³</small></strong></article>; })}</div> : <div className="mobile-empty-state compact"><School size={20}/><b>No sensitive assets registered</b><span>Add a school, hospital or transit hub with the admin key to enable nearby exposure screening.</span></div>}
        </section>
      </div>
      {coverage?.note && <div className="mobile-soft-note"><AlertTriangle size={14}/><span>{coverage.note}</span></div>}
    </section>}

    {activeTab === 'actions' && <section className="mobile-tab-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">EVIDENCE TO ACTION</span><h3>Environmental intervention queue</h3><p>Repeated, quality-screened pollution evidence becomes an operator review task with recommended field checks.</p></div><button className="monitor-primary" onClick={runInterventionEvaluation} disabled={evaluating}><Activity size={14}/>{evaluating ? 'Evaluating 7-day data…' : 'Evaluate last 7 days'}</button></div>
      <div className="mobile-operator-key"><label>Operator admin key<input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} autoComplete="off" placeholder="Enter IOT_ADMIN_KEY configured on the backend"/></label><span>Required to evaluate or update intervention tasks.</span></div>
      <div className="mobile-action-explainer"><div><span><AlertTriangle size={17}/></span><div><b>From measurement to intervention</b><p>The engine looks for repeated daily PM2.5 elevation or a strong one-day spike. It creates review tasks for road-dust inspection, idling review, reference co-location and repeat mobile passes.</p></div></div><div><ShieldCheck size={15}/><small>Actions are advisory. No road, vehicle or signal is controlled automatically.</small></div></div>
      <section className="monitor-panel mobile-interventions-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">OPERATOR WORK QUEUE</span><h3>Field investigation tasks</h3><p>Record acknowledgement and resolution to maintain an audit trail.</p></div><select value={taskFilter} onChange={(e) => setTaskFilter(e.target.value)}><option value="open">Open</option><option value="acknowledged">Acknowledged</option><option value="resolved">Resolved</option><option value="all">All tasks</option></select></div>
        {visibleTasks.length ? <div className="mobile-task-list">{visibleTasks.map((task) => <article key={task.id} className="mobile-task-card"><div className="mobile-task-top"><span className={`task-severity ${task.severity}`}>{task.severity}</span><span className={`task-status ${task.status}`}>{task.status}</span><small>{ago(task.last_detected_at)}</small></div><h4>{task.title}</h4><p>{task.summary}</p><div className="mobile-task-evidence"><span><Gauge size={13}/> PM2.5 threshold: {fmt(task.evidence?.threshold_ugm3)} µg/m³</span><span><Activity size={13}/> {fmt(task.evidence?.observations, 0)} samples</span><span><MapPinned size={13}/> Cell {task.cell_id}</span></div>
          {task.recommended_actions?.length > 0 && <ul>{task.recommended_actions.map((action) => <li key={action.code || action.label}>{action.label}</li>)}</ul>}
          <div className="mobile-task-actions">{task.status === 'open' && <button className="monitor-button" onClick={() => updateTask(task, 'acknowledged')} disabled={updatingTask === task.id}>{updatingTask === task.id ? 'Updating…' : 'Acknowledge'}</button>}{task.status !== 'resolved' && <button className="monitor-primary" onClick={() => updateTask(task, 'resolved')} disabled={updatingTask === task.id}>Mark resolved <CheckCircle2 size={13}/></button>}</div>
        </article>)}</div> : <div className="mobile-empty-state"><CheckCircle2 size={22}/><b>No {taskFilter === 'all' ? '' : `${taskFilter} `}intervention tasks</b><span>Run the seven-day evaluation after enough mobile readings have accumulated to detect recurring signals.</span></div>}
      </section>
    </section>}

    <footer className="mobile-intelligence-footer"><span>URBANSARTHI MOBILE INTELLIGENCE</span><span>Latest source timestamp: {timestamp(overview?.generated_at)} · Concentration data is not official CPCB AQI.</span></footer>
  </main>;
}
