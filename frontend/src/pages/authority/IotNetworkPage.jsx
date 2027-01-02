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
const timestamp = (value) => value ? new Date(value).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
const vehicleLabel = (value) => ({ bus: 'City bus', school_bus: 'School bus', ambulance: 'Ambulance', municipal: 'Municipal vehicle', fleet: 'Fleet vehicle', test_vehicle: 'Prototype vehicle' }[value] || value || 'Vehicle');
const vehicleIcon = (value) => value === 'ambulance' ? Siren : value === 'school_bus' ? School : value === 'municipal' ? Truck : RadioTower;
const tabItems = [
  { id: 'connect', label: 'Connect a sensor', icon: Wifi },
  { id: 'fleet', label: 'Our sensors', icon: RadioTower },
  { id: 'air', label: 'Measured air', icon: Wind },
  { id: 'coverage', label: 'Where to drive next', icon: Crosshair },
  { id: 'actions', label: 'Checks to do', icon: ClipboardCheck },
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
    if (failed.length === calls.length) setRefreshError('Our server isn’t answering. Please try again in a minute.');
    else if (failed.length) setRefreshError('Some parts of this page didn’t load. The rest is up to date.');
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
    description: `${item.sample_count} readings · ${item.freshness} · ${item.device_count} device(s)`, kind: 'critical',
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
    catch { notify('This browser doesn’t allow copying. Select the text instead.'); }
  }

  async function provisionDevice(event) {
    event.preventDefault();
    if (!adminKey.trim()) { notify('Enter the sensor admin key first.'); return; }
    setProvisioning(true);
    try {
      const payload = { ...fleetForm, sampling_interval_seconds: Number(fleetForm.sampling_interval_seconds), calibration_status: 'uncalibrated' };
      const result = await api.post(`${ROOT}/devices/provision`, payload, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      setProvisioned(result.credentials);
      setShowProvisionForm(false);
      setActiveTab('connect');
      notify('Sensor added. Copy the one-time code now.');
      await refresh();
    } catch (error) { notify(error.message || 'The sensor couldn’t be added.'); }
    finally { setProvisioning(false); }
  }

  async function createAsset(event) {
    event.preventDefault();
    if (!adminKey.trim()) { notify('Enter the sensor admin key first.'); return; }
    setAssetSaving(true);
    try {
      await api.post(`${ROOT}/assets`, { ...assetForm, latitude: Number(assetForm.latitude), longitude: Number(assetForm.longitude), radius_m: Number(assetForm.radius_m) }, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      setShowAssetForm(false);
      setAssetForm((current) => ({ ...current, name: '' }));
      notify('Place added. Dust near it appears after a sensor drives past.');
      await refresh();
    } catch (error) { notify(error.message || 'This place couldn’t be added.'); }
    finally { setAssetSaving(false); }
  }

  function openCalibration(item) {
    setCalibrationDevice(item);
    setCalibrationForm({ calibration_status: item.calibration_status === 'reference_calibrated' ? 'reference_calibrated' : 'collocated', pm25_slope: '1', pm25_offset: '0', pm10_slope: '1', pm10_offset: '0', calibration_note: '' });
  }

  async function saveCalibration(event) {
    event.preventDefault();
    if (!adminKey.trim()) { notify('Enter the sensor admin key first.'); return; }
    setCalibrating(true);
    try {
      await api.patch(`${ROOT}/devices/${encodeURIComponent(calibrationDevice.device_id)}/calibration`, { ...calibrationForm, pm25_slope: Number(calibrationForm.pm25_slope), pm25_offset: Number(calibrationForm.pm25_offset), pm10_slope: Number(calibrationForm.pm10_slope), pm10_offset: Number(calibrationForm.pm10_offset) }, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      notify('Saved. New readings will use this correction.');
      setCalibrationDevice(null);
      await refresh();
    } catch (error) { notify(error.message || 'The correction couldn’t be saved.'); }
    finally { setCalibrating(false); }
  }

  async function runInterventionEvaluation() {
    if (!adminKey.trim()) { notify('Enter the sensor admin key first.'); return; }
    setEvaluating(true);
    try {
      const result = await api.post(`${ROOT}/interventions/evaluate?days=7`, undefined, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      notify(`${result.interventions_created_or_updated || 0} tasks added or updated.`);
      await refresh();
    } catch (error) { notify(error.message || 'The check didn’t finish.'); }
    finally { setEvaluating(false); }
  }

  async function updateTask(task, status) {
    if (!adminKey.trim()) { notify('Enter the sensor admin key first.'); return; }
    setUpdatingTask(task.id);
    try {
      await api.patch(`${ROOT}/interventions/${task.id}`, { status }, { headers: { 'X-IoT-Admin-Key': adminKey.trim() } });
      notify(status === 'resolved' ? 'Marked as done.' : 'Marked as started.');
      await refresh();
    } catch (error) { notify(error.message || 'The task couldn’t be changed.'); }
    finally { setUpdatingTask(null); }
  }

  async function refreshCoverage() {
    setCoverageLoading(true);
    try {
      const q = new URLSearchParams({ ...coverageBounds, hours: '24', gap_limit: '250' });
      const result = await api.get(`${ROOT}/coverage?${q}`);
      setCoverage(result);
      notify('Checked again.');
    } catch (error) { notify(error.message || 'The area couldn’t be checked.'); }
    finally { setCoverageLoading(false); }
  }

  async function checkConnection() {
    setCheckingConnection(true);
    try {
      const result = await api.get(`${ROOT}/overview`, { timeoutMs: 12000, fallbackGraceMs: 0 });
      setConnectionCheck({ ok: true, checkedAt: new Date().toISOString(), registered: result?.fleet?.registered || 0, online: result?.fleet?.online || 0 });
      await refresh();
      notify('Our server is ready.');
    } catch (error) {
      setConnectionCheck({ ok: false, checkedAt: new Date().toISOString(), message: error.message || 'Please try again in a minute.' });
      notify('Our server isn’t answering.');
    } finally {
      setCheckingConnection(false);
    }
  }

  const firmwareUrl = '/esp32_mobile_node.ino';
  const apiEndpoint = `${API_BASE_URL}${ROOT}/telemetry/batch`;
  return <div className="monitor-page mobile-intelligence-page">
    <PageIntro title="Device setup" description="Add a sensor, check that it is sending, and see where it has measured." action={<button className="monitor-button" onClick={refresh} disabled={loading}><RefreshCw size={14} className={loading ? 'monitor-spin' : ''}/>{loading ? 'Refreshing' : 'Refresh'}</button>} />

    {refreshError && <div className="monitor-alert mobile-api-alert"><AlertTriangle size={15}/><span>{refreshError}</span></div>}

    <section className="mobile-network-hero">
      <div className="mobile-network-copy">
        <span className="monitor-overline"><RadioTower size={14}/> OUR MOVING SENSORS</span>
        <h2>Measure the city<br/><em>while it moves.</em></h2>
        <p>A small sensor rides on a vehicle and measures dust (PM2.5 and PM10) street by street. If the internet drops, it keeps measuring and sends the readings later.</p>
        <div className="mobile-hero-meta">
          <span><i className="status-pulse"/> {fleetStats.online || 0} sending now</span>
          <span><ShieldCheck size={14}/> Each sensor has its own key</span>
          <span><CloudUpload size={14}/> Works without internet</span>
        </div>
      </div>
      <div className="mobile-network-orbit" aria-hidden="true">
        <div className="mobile-orbit-core"><RadioTower size={30}/><b>SENSOR<br/>NETWORK</b></div>
        <span className="mobile-orbit-node node-1"><Truck size={15}/></span><span className="mobile-orbit-node node-2"><School size={15}/></span><span className="mobile-orbit-node node-3"><Siren size={15}/></span>
        <i className="orbit-ring ring-a"/><i className="orbit-ring ring-b"/><i className="orbit-ring ring-c"/>
      </div>
    </section>

    <section className="mobile-intelligence-kpis">
      <article><span className="mobile-kpi-icon green"><RadioTower size={17}/></span><small>Sensors added</small><strong>{fmt(fleetStats.registered, 0)}</strong><em>{fmt(fleetStats.online, 0)} on · {fmt(fleetStats.offline, 0)} off</em></article>
      <article><span className="mobile-kpi-icon blue"><Activity size={17}/></span><small>Readings in 24 hours</small><strong>{fmt(environmentStats.observations_24h, 0)}</strong><em>After removing faulty values</em></article>
      <article><span className="mobile-kpi-icon amber"><MapPinned size={17}/></span><small>Places measured</small><strong>{fmt(environmentStats.observed_grid_cells_24h, 0)}</strong><em>Squares of about 100 m</em></article>
      <article><span className="mobile-kpi-icon rose"><ClipboardCheck size={17}/></span><small>Checks to do</small><strong>{fmt(operationStats.open_interventions, 0)}</strong><em>For a person to look at</em></article>
    </section>

    <nav className="mobile-intelligence-tabs" aria-label="Device setup sections">
      {tabItems.map(({ id, label, icon: Icon }) => <button key={id} className={activeTab === id ? 'active' : ''} onClick={() => setActiveTab(id)}><Icon size={15}/>{label}{id === 'actions' && operationStats.open_interventions > 0 && <i>{operationStats.open_interventions}</i>}</button>)}
    </nav>

    {activeTab === 'connect' && <section className="mobile-tab-content mobile-connect-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">ADD A SENSOR</span><h3>Connect a sensor in four steps</h3><p>The city team adds the sensor here once. After that, its owner only needs a phone and their home Wi-Fi password.</p></div><button className="monitor-primary" onClick={() => { setActiveTab('fleet'); setShowProvisionForm(true); }}><Plus size={15}/> Add a sensor</button></div>
            {provisioned && <section className="mobile-credential-reveal"><div><CheckCircle2 size={19}/><div><b>One-time code for this sensor</b><span>Type it on the sensor’s setup page, together with the Wi-Fi name and password.</span></div></div><div className="mobile-claim-meta"><span><small>SENSOR NAME</small><b>{provisioned.device_id}</b></span><span><small>SETUP WI-FI</small><b>{provisioned.setup_ap_ssid}</b></span><span><small>EXPIRES</small><b>{timestamp(provisioned.claim_expires_at)}</b></span></div><div className="mobile-secret-row"><code>{provisioned.claim_code}</code><button className="monitor-button" onClick={() => copy(provisioned.claim_code)}>Copy the code</button><button className="monitor-icon-button" aria-label="Hide the code" onClick={() => setProvisioned(null)}><XCircle size={17}/></button></div><p className="mobile-claim-warning">Copy it now. For safety it is shown only once.</p></section>}
      <section className="mobile-connect-steps">
        <article><span>01</span><div><b>Add it here</b><p>Press “Add a sensor”. You need the sensor admin key. You get a one-time code.</p></div></article>
        <article><span>02</span><div><b>Load the program</b><p>Whoever builds the sensor loads our program on it once, with its name and our server’s address.</p></div></article>
        <article><span>03</span><div><b>Connect it to Wi-Fi</b><p>On a phone, join the Wi-Fi called <strong>UrbanSaarthi-XXXXXX</strong> and open <strong>http://192.168.4.1</strong>. Enter your home Wi-Fi and the code.</p></div></article>
        <article><span>04</span><div><b>See the readings</b><p>It measures every 5 seconds. The readings appear under “Our sensors”.</p></div></article>
      </section>
      <section className="monitor-panel mobile-connect-status"><div className="monitor-panel-heading"><div><span className="monitor-kicker">OUR SERVER</span><h3>Is our server ready for readings?</h3><p>This only checks the connection. It adds no readings.</p></div><button className="monitor-primary" onClick={checkConnection} disabled={checkingConnection}><RefreshCw size={14} className={checkingConnection ? 'monitor-spin' : ''}/>{checkingConnection ? 'Checking…' : 'Check now'}</button></div>
        <div className="mobile-protocol-url"><span>POST</span><code>{apiEndpoint}</code><button onClick={() => copy(apiEndpoint)}>Copy address</button></div>
        {connectionCheck && <div className={`mobile-connection-result ${connectionCheck.ok ? 'success' : 'error'}`}><span>{connectionCheck.ok ? 'Our server is ready' : 'Our server isn’t answering'}</span><b>{connectionCheck.ok ? `${connectionCheck.online} on · ${connectionCheck.registered} added` : connectionCheck.message}</b><small>Checked {timestamp(connectionCheck.checkedAt)}</small></div>}
      </section>
      <section className="monitor-panel mobile-connect-status"><div className="monitor-panel-heading"><div><span className="monitor-kicker">FOR THE OWNER</span><h3>What to enter on the phone</h3><p>The sensor shows its own small setup page. It is not part of this website.</p></div><Wifi size={20}/></div>
        <div className="mobile-owner-setup"><div><small>WI-FI TO JOIN</small><b>UrbanSaarthi-XXXXXX</b></div><div><small>PAGE TO OPEN</small><b>http://192.168.4.1</b></div><div><small>WHAT TO ENTER</small><b>Wi-Fi name, Wi-Fi password, one-time code</b></div></div>
      </section>
      <section className="monitor-panel mobile-connect-status"><div className="monitor-panel-heading"><div><span className="monitor-kicker">RIGHT NOW</span><h3>Sensors sending now</h3><p>Only real readings are counted.</p></div><button className="monitor-button" onClick={refresh} disabled={loading}><RefreshCw size={14}/>{loading ? 'Refreshing…' : 'Refresh'}</button></div>
        <div className="mobile-connect-activity"><strong>{activeVehicles.length} on</strong><span>{vehicles.length - activeVehicles.length} off · {fmt(environmentStats.observations_24h, 0)} readings in the last 24 hours</span>{vehicles.length > 0 && <button className="text-action" onClick={() => setActiveTab('fleet')}>See our sensors <ArrowUpRight size={13}/></button>}</div>
      </section>
      <div className="mobile-intelligence-footnote"><ShieldCheck size={15}/><span>Every sensor has its own secret key, so losing one does not put the others at risk.</span></div>
    </section>}

    {activeTab === 'fleet' && <section className="mobile-tab-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">OUR SENSORS</span><h3>Every sensor and its last reading</h3><p>A sensor shows as off when it has not sent anything for a while.</p></div><button className="monitor-primary" onClick={() => setShowProvisionForm(!showProvisionForm)}><Plus size={14}/> Add a sensor</button></div>
      {showProvisionForm && <section className="monitor-panel mobile-form-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">ADD A SENSOR</span><h3>Add a new sensor</h3><p>The admin key is used for this request only and is not saved. Never put it in the sensor’s program.</p></div><KeyRound size={20}/></div>
        <form className="mobile-form-grid" onSubmit={provisionDevice}>
          <label className="span-2">Sensor admin key<input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} placeholder="From your server’s settings" autoComplete="off" required/></label>
          <label>Sensor name<input value={fleetForm.device_id} onChange={(e) => setFleetForm({ ...fleetForm, device_id: e.target.value })} required/></label>
          <label>Vehicle number<input value={fleetForm.vehicle_id} onChange={(e) => setFleetForm({ ...fleetForm, vehicle_id: e.target.value })} required/></label>
          <label>Vehicle type<select value={fleetForm.vehicle_type} onChange={(e) => setFleetForm({ ...fleetForm, vehicle_type: e.target.value })}><option value="bus">City bus</option><option value="school_bus">School bus</option><option value="ambulance">Ambulance</option><option value="municipal">Municipal vehicle</option><option value="fleet">Delivery vehicle</option><option value="test_vehicle">Test vehicle</option></select></label>
          <label>Sensor model<input value={fleetForm.sensor_model} onChange={(e) => setFleetForm({ ...fleetForm, sensor_model: e.target.value })}/></label>
          <label>Seconds between readings<input type="number" min="1" max="300" value={fleetForm.sampling_interval_seconds} onChange={(e) => setFleetForm({ ...fleetForm, sampling_interval_seconds: e.target.value })}/></label>
          <label className="span-2">Name to show<input value={fleetForm.display_name} onChange={(e) => setFleetForm({ ...fleetForm, display_name: e.target.value })}/></label>
          <div className="span-2 mobile-form-actions"><button type="button" className="monitor-button" onClick={() => setShowProvisionForm(false)}>Cancel</button><button className="monitor-primary" type="submit" disabled={provisioning}>{provisioning ? 'Adding…' : 'Add this sensor'}</button></div>
        </form>
      </section>}

      <div className="mobile-fleet-grid">
        <section className="monitor-panel mobile-map-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">MAP</span><h3>Where the sensors are</h3><p>A sensor appears here once it has a GPS position.</p></div><span className="monitor-live-badge">{mapVehicles.length} on the map</span></div>
          {mapVehicles.length ? <CityMap city="Lucknow" markers={fleetMarkers} zoom={12} className="mobile-fleet-map"/> : <div className="mobile-empty-map"><MapPinned size={23}/><b>No positions yet</b><span>A sensor appears here after it sends its first GPS position. GPS needs open sky.</span></div>}
        </section>
        <section className="monitor-panel mobile-vehicle-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">STATUS</span><h3>Sensors</h3><p>{vehicles.length} added</p></div><span className="mobile-mini-status"><i/> Connected</span></div>
          {vehicles.length ? <div className="mobile-vehicle-list">{vehicles.map((item) => {
            const Icon = vehicleIcon(item.vehicle_type);
            const reading = item.latest_reading || {};
            const locationText = item.location ? `${Number(item.location.latitude).toFixed(5)}, ${Number(item.location.longitude).toFixed(5)}` : 'No GPS position';
            return <article className="mobile-vehicle-card" key={item.device_id}>
              <header><span className={`mobile-vehicle-icon ${item.status}`}><Icon size={19}/></span><div className="mobile-vehicle-meta"><b>{item.display_name || item.device_id}</b><small>{item.device_id} · {vehicleLabel(item.vehicle_type)} · {item.vehicle_id}</small><small>{item.sensor_model || 'Sensor not specified'} · Program {item.firmware_version || 'version not sent'}</small></div><div className="mobile-vehicle-state"><em className={item.status}>{item.status}</em><small>{ago(item.last_telemetry_at || item.last_seen_at)}</small></div></header>
              <div className="mobile-vehicle-readings">
                <div className="primary-reading"><small>PM2.5</small><strong>{fmt(reading.pm25_ugm3)}</strong><span>µg/m³</span></div>
                <div className="primary-reading"><small>PM10</small><strong>{fmt(reading.pm10_ugm3)}</strong><span>µg/m³</span></div>
                <div><small>Speed</small><b>{reading.speed_kmph == null ? '—' : `${fmt(reading.speed_kmph)} km/h`}</b></div>
                <div><small>Temperature</small><b>{reading.temperature_c == null ? '—' : `${fmt(reading.temperature_c)} °C`}</b></div>
                <div><small>Humidity</small><b>{reading.humidity_percent == null ? '—' : `${fmt(reading.humidity_percent)}%`}</b></div>
                <div><small>Battery</small><b>{item.battery_voltage == null ? '—' : `${fmt(item.battery_voltage, 2)} V`}</b></div>
                <div><small>Wi-Fi signal</small><b>{item.signal_rssi == null ? '—' : `${fmt(item.signal_rssi, 0)} dBm`}</b></div>
                <div><small>Reading quality</small><b>{reading.quality_score == null ? '—' : `${fmt(reading.quality_score, 0)}/100`}</b></div>
              </div>
              <footer><span><MapPinned size={13}/> {locationText}</span><span>Reading no. {reading.sequence_number ?? '—'} · {timestamp(reading.observed_at || item.last_telemetry_at)}</span><span>Correction: {String(item.calibration_status || 'uncalibrated').replace('uncalibrated', 'not set').replaceAll('_', ' ')}</span><button type="button" className="mobile-calibrate-link" onClick={() => openCalibration(item)}>Correct its readings</button></footer>
              {reading.quality_flags?.length > 0 && <div className="mobile-reading-flags"><AlertTriangle size={13}/>{reading.quality_flags.join(' · ')}</div>}
            </article>;
          })}</div> : <div className="mobile-empty-state"><RadioTower size={21}/><b>No sensors yet</b><span>Add your first sensor to see its readings here.</span></div>}
        </section>
      </div>
      {calibrationDevice && <section className="monitor-panel mobile-calibration-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">CORRECT THE READINGS</span><h3>Correct {calibrationDevice.device_id}</h3><p>Use this after comparing the sensor with an official station. It changes new readings only.</p></div><button type="button" className="monitor-icon-button" onClick={() => setCalibrationDevice(null)} aria-label="Close"><XCircle size={16}/></button></div><form className="mobile-form-grid" onSubmit={saveCalibration}><label className="span-2">Sensor admin key<input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} autoComplete="off" required/></label><label>How was it checked?<select value={calibrationForm.calibration_status} onChange={(e) => setCalibrationForm({ ...calibrationForm, calibration_status: e.target.value })}><option value="uncalibrated">Not checked</option><option value="collocated">Placed next to a station</option><option value="reference_calibrated">Corrected against a station</option></select></label><label>PM2.5: multiply by<input type="number" min="0.1" max="5" step="0.001" value={calibrationForm.pm25_slope} onChange={(e) => setCalibrationForm({ ...calibrationForm, pm25_slope: e.target.value })}/></label><label>PM2.5: then add (µg/m³)<input type="number" min="-100" max="100" step="0.1" value={calibrationForm.pm25_offset} onChange={(e) => setCalibrationForm({ ...calibrationForm, pm25_offset: e.target.value })}/></label><label>PM10: multiply by<input type="number" min="0.1" max="5" step="0.001" value={calibrationForm.pm10_slope} onChange={(e) => setCalibrationForm({ ...calibrationForm, pm10_slope: e.target.value })}/></label><label>PM10: then add (µg/m³)<input type="number" min="-100" max="100" step="0.1" value={calibrationForm.pm10_offset} onChange={(e) => setCalibrationForm({ ...calibrationForm, pm10_offset: e.target.value })}/></label><label className="span-2">Note<input value={calibrationForm.calibration_note} onChange={(e) => setCalibrationForm({ ...calibrationForm, calibration_note: e.target.value })} minLength="3" maxLength="1000" required placeholder="Which station, when and how"/></label><div className="span-2 mobile-form-actions"><button type="button" className="monitor-button" onClick={() => setCalibrationDevice(null)}>Cancel</button><button className="monitor-primary" disabled={calibrating}>{calibrating ? 'Saving…' : 'Save'}</button></div></form></section>}
      <section className="monitor-panel mobile-device-protocol"><div className="monitor-panel-heading"><div><span className="monitor-kicker">FOR DEVELOPERS</span><h3>How the sensor talks to our server</h3><p>For whoever builds the sensor. Nobody else needs this.</p></div><a className="monitor-button" href={firmwareUrl} download><ArrowDownToLine size={14}/> Download the program</a></div>
        <div className="mobile-protocol-url"><span>POST</span><code>{apiEndpoint}</code><button onClick={() => copy(apiEndpoint)}>Copy address</button></div>
        <div className="mobile-protocol-grid"><div><small>HEADERS</small><code>X-Device-ID</code><code>X-Device-Key</code></div><div><small>WHAT TO SEND</small><code>firmware_version</code><code>batch_id</code><code>readings[]</code></div><div><small>IN EACH READING</small><code>sequence_number</code><code>observed_at · latitude · longitude</code><code>pm25 · pm10 · speed_kmph</code></div></div>
        <div className="mobile-soft-note"><ShieldCheck size={15}/><span>Keys are stored scrambled. If a reading is sent twice, it is counted once. Always use an https address.</span></div>
      </section>
    </section>}

    {activeTab === 'air' && <section className="mobile-tab-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">MEASURED AIR</span><h3>What our sensors found</h3><p>Average dust in squares of about 100 m. These are µg/m³, not AQI.</p></div><span className="mobile-unit-pill">PM2.5 · µg/m³</span></div>
      <div className="mobile-air-grid"><section className="monitor-panel mobile-map-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">MAP</span><h3>Where we have measured</h3><p>The dirtiest places are listed first.</p></div><span className="monitor-live-badge">{heatmap.length} places</span></div>
        {heatMarkers.length ? <CityMap city="Lucknow" markers={heatMarkers} zoom={12} className="mobile-air-map"/> : <div className="mobile-empty-map"><Wind size={23}/><b>No recent readings</b><span>Places appear here about 15 minutes after a sensor drives past.</span></div>}
        <div className="mobile-map-note"><AlertTriangle size={14}/> An empty area means we have not measured there. It does not mean the air is clean.</div>
      </section>
      <section className="monitor-panel mobile-hotspot-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">DIRTIEST PLACES</span><h3>Places to look at first</h3><p>Where dust was high or clearly above its surroundings.</p></div><span className="mobile-alert-count">{hotspots.filter((item) => item.hotspot).length} marked</span></div>
        {hotspots.length ? <div className="mobile-hotspot-list">{hotspots.slice(0, 12).map((item) => <article key={item.cell_id} className="mobile-hotspot-row"><span className={`hotspot-severity ${item.hotspot ? 'flagged' : ''}`}><Wind size={15}/></span><div><b>{item.hotspot ? 'Look here first' : 'For comparison'}</b><small>{item.cell_id} · {item.sample_count} readings · {ago(item.latest_observation_at)}</small><small>{item.signal?.replaceAll('_', ' ')}</small></div><div className="mobile-hotspot-value"><strong>{fmt(item.pm25_mean_ugm3)}</strong><small>µg/m³</small></div></article>)}</div> : <div className="mobile-empty-state"><Activity size={21}/><b>Nothing to show yet</b><span>A place needs at least three good readings.</span></div>}
      </section></div>
      <div className="mobile-intelligence-footnote"><ShieldCheck size={15}/><span>Use this to decide where to look. It is not an official AQI, a legal finding or medical advice.</span></div>
    </section>}

    {activeTab === 'coverage' && <section className="mobile-tab-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">WHERE TO DRIVE NEXT</span><h3>Where should the next vehicle go?</h3><p>Finds places nobody has measured, with schools and hospitals first.</p></div><button className="monitor-button" onClick={refreshCoverage} disabled={coverageLoading}><Crosshair size={14}/>{coverageLoading ? 'Checking…' : 'Check again'}</button></div>
      <section className="monitor-panel mobile-coverage-controls"><div className="monitor-panel-heading"><div><span className="monitor-kicker">AREA</span><h3>Area to check</h3><p>It starts with Lucknow. Change the edges for another area.</p></div><SlidersHorizontal size={18}/></div>
        <div className="mobile-bounds-grid">{[['min_latitude','South edge (latitude)'],['min_longitude','West edge (longitude)'],['max_latitude','North edge (latitude)'],['max_longitude','East edge (longitude)']].map(([key, label]) => <label key={key}>{label}<input value={coverageBounds[key]} type="number" step="any" onChange={(e) => setCoverageBounds({ ...coverageBounds, [key]: e.target.value })}/></label>)}</div>
        <div className="mobile-coverage-summary">{coverage ? <><b>{fmt(coverage.coverage_percent, 1)}% measured</b><span>{fmt(coverage.covered_cells_in_area, 0)} of {fmt(coverage.expected_cells_in_area, 0)} squares measured in the last 24 hours · {fmt(coverage.total_unobserved_cells, 0)} still to do · {fmt(coverage.online_sensor_vehicles, 0)} sensors on</span></> : <span>This appears when our server answers.</span>}</div>
      </section>
      <div className="mobile-asset-grid">
        <section className="monitor-panel mobile-coverage-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">STILL TO MEASURE</span><h3>Places to measure next</h3><p>Places within 1 km of a school or hospital on your list come first.</p></div><span className="mobile-alert-count">{coverage?.unobserved_cells?.length || 0} shown</span></div>
          {coverage?.unobserved_cells?.length ? <div className="mobile-gap-list">{coverage.unobserved_cells.slice(0, 14).map((gap) => <article key={gap.cell_id}><span className={gap.priority === 'high_near_sensitive_asset' ? 'gap-priority high' : 'gap-priority'}><Crosshair size={14}/></span><div><b>{gap.priority === 'high_near_sensitive_asset' ? 'Near a school or hospital' : 'Not measured yet'}</b><small>{gap.cell_id} · {gap.nearest_sensitive_asset?.name || 'No school or hospital from your list nearby'}</small><small>{gap.recommended_vehicle_id ? `Nearest sensor: ${gap.recommended_vehicle_id} · ${fmt(gap.nearest_online_vehicle?.distance_m)} m away` : 'No sensor is on nearby'}</small></div><span className="gap-action-label">{gap.recommended_vehicle_id ? 'Suggested' : 'Nobody yet'}</span></article>)}</div> : <div className="mobile-empty-state"><CheckCircle2 size={21}/><b>Nothing left to measure here</b><span>Change the area to check somewhere else.</span></div>}
        </section>
        <section className="monitor-panel mobile-assets-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">SCHOOLS AND HOSPITALS</span><h3>Places to protect</h3><p>Shows the dust measured near each one.</p></div><button className="monitor-button" onClick={() => setShowAssetForm(!showAssetForm)}><Plus size={13}/> Add location</button></div>
          {showAssetForm && <form className="mobile-form-grid compact" onSubmit={createAsset}><label className="span-2">Sensor admin key<input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} autoComplete="off" required/></label><label className="span-2">Location name<input value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} required placeholder="e.g. Government Inter College"/></label><label>Type<select value={assetForm.asset_type} onChange={(e) => setAssetForm({ ...assetForm, asset_type: e.target.value })}><option value="school">School</option><option value="hospital">Hospital</option><option value="eldercare">Care home</option><option value="transit_hub">Bus or railway station</option><option value="public_space">Public space</option></select></label><label>Radius · metres<input type="number" min="50" max="3000" value={assetForm.radius_m} onChange={(e) => setAssetForm({ ...assetForm, radius_m: e.target.value })}/></label><label>Latitude<input type="number" step="any" value={assetForm.latitude} onChange={(e) => setAssetForm({ ...assetForm, latitude: e.target.value })}/></label><label>Longitude<input type="number" step="any" value={assetForm.longitude} onChange={(e) => setAssetForm({ ...assetForm, longitude: e.target.value })}/></label><div className="span-2 mobile-form-actions"><button type="button" className="monitor-button" onClick={() => setShowAssetForm(false)}>Cancel</button><button className="monitor-primary" disabled={assetSaving}>{assetSaving ? 'Saving…' : 'Add this place'}</button></div></form>}
          {assets.length ? <div className="mobile-asset-list">{assets.map((row) => { const air = row.air_quality || {}; return <article key={row.asset.public_id}><span className="mobile-asset-icon">{row.asset.asset_type === 'school' ? <School size={16}/> : row.asset.asset_type === 'hospital' ? <Siren size={16}/> : <MapPinned size={16}/>}</span><div><b>{row.asset.name}</b><small>{row.asset.asset_type.replaceAll('_', ' ')} · {air.observations || 0} readings nearby</small><small>{air.status === 'no_recent_mobile_observation' ? 'No recent readings nearby' : `Latest: ${ago(air.latest_observation_at)} · ${fmt(air.reference_calibrated_share_percent, 0)}% from corrected sensors`}</small></div><strong>{fmt(air.average_pm25_ugm3)}<small> µg/m³</small></strong></article>; })}</div> : <div className="mobile-empty-state compact"><School size={20}/><b>No places yet</b><span>Add a school or hospital to see the dust measured near it.</span></div>}
        </section>
      </div>
      {coverage?.note && <div className="mobile-soft-note"><AlertTriangle size={14}/><span>{coverage.note}</span></div>}
    </section>}

    {activeTab === 'actions' && <section className="mobile-tab-content">
      <div className="mobile-section-head"><div><span className="monitor-kicker">CHECKS TO DO</span><h3>Places someone should visit</h3><p>When dust stays high in one place, it becomes a task for a person to check.</p></div><button className="monitor-primary" onClick={runInterventionEvaluation} disabled={evaluating}><Activity size={14}/>{evaluating ? 'Checking 7 days…' : 'Check the last 7 days'}</button></div>
      <div className="mobile-operator-key"><label>Sensor admin key<input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} autoComplete="off" placeholder="From your server’s settings"/></label><span>Needed to run the check or change a task.</span></div>
      <div className="mobile-action-explainer"><div><span><AlertTriangle size={17}/></span><div><b>How a task is made</b><p>We look for dust that is high on several days, or very high on one day. The task then suggests what to check, such as road dust or vehicles left running.</p></div></div><div><ShieldCheck size={15}/><small>These are suggestions only. Nothing is controlled automatically.</small></div></div>
      <section className="monitor-panel mobile-interventions-panel"><div className="monitor-panel-heading"><div><span className="monitor-kicker">TASKS</span><h3>What needs checking</h3><p>Mark a task when you start it and when it is done.</p></div><select value={taskFilter} onChange={(e) => setTaskFilter(e.target.value)}><option value="open">Open</option><option value="acknowledged">Started</option><option value="resolved">Done</option><option value="all">All tasks</option></select></div>
        {visibleTasks.length ? <div className="mobile-task-list">{visibleTasks.map((task) => <article key={task.id} className="mobile-task-card"><div className="mobile-task-top"><span className={`task-severity ${task.severity}`}>{task.severity}</span><span className={`task-status ${task.status}`}>{task.status}</span><small>{ago(task.last_detected_at)}</small></div><h4>{task.title}</h4><p>{task.summary}</p><div className="mobile-task-evidence"><span><Gauge size={13}/> PM2.5 limit used: {fmt(task.evidence?.threshold_ugm3)} µg/m³</span><span><Activity size={13}/> {fmt(task.evidence?.observations, 0)} readings</span><span><MapPinned size={13}/> Area {task.cell_id}</span></div>
          {task.recommended_actions?.length > 0 && <ul>{task.recommended_actions.map((action) => <li key={action.code || action.label}>{action.label}</li>)}</ul>}
          <div className="mobile-task-actions">{task.status === 'open' && <button className="monitor-button" onClick={() => updateTask(task, 'acknowledged')} disabled={updatingTask === task.id}>{updatingTask === task.id ? 'Saving…' : 'Start this task'}</button>}{task.status !== 'resolved' && <button className="monitor-primary" onClick={() => updateTask(task, 'resolved')} disabled={updatingTask === task.id}>Mark as done <CheckCircle2 size={13}/></button>}</div>
        </article>)}</div> : <div className="mobile-empty-state"><CheckCircle2 size={22}/><b>Nothing to check</b><span>Press “Check the last 7 days” once the sensors have measured for a few days.</span></div>}
      </section>
    </section>}

    <footer className="mobile-intelligence-footer"><span>URBANSAARTHI</span><span>Updated {timestamp(overview?.generated_at)} · Dust in µg/m³, not an official AQI.</span></footer>
  </div>;
}
