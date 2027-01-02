import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Pause, Play, RadioTower, Settings2 } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { api, API_BASE_URL } from '../../services/api/client.js';
import { aqiBand, subIndex } from '../../services/cpcb.js';
import { formatAgo, formatDateTime, formatNumber, formatTime } from '../../utils/format.js';

const MAIN = [['pm25_ug_m3', 'PM2.5', 'µg/m³', 0], ['pm10_ug_m3', 'PM10', 'µg/m³', 0], ['co2_ppm', 'CO₂', 'ppm', 0], ['temperature_c', 'Temperature', '°C', 1], ['humidity_pct', 'Humidity', '%', 0], ['speed_kmh', 'Speed', 'km/h', 0]];
const MORE = [['pm1_ug_m3', 'PM1'], ['pm4_ug_m3', 'PM4'], ['particle_size_um', 'Typical particle size (µm)'], ['satellites_used', 'GPS satellites'], ['gps_status', 'GPS status'], ['sps30_status', 'SPS30 status'], ['dht_status', 'DHT11 status'], ['co2_status', 'MH-Z19C status'], ['wifi_connected', 'Wi-Fi'], ['uptime_s', 'Uptime (s)'], ['sample_id', 'Sample number']];
const QUIET = { timeoutMs: 9000, fallbackGraceMs: 0 };
const located = (item) => typeof item?.reading?.latitude === 'number' && typeof item?.reading?.longitude === 'number';
const plain = (value) => (value == null || value === '' ? 'Not sent' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value));
const pmKind = (pm) => (pm == null ? 'none' : pm > 90 ? 'critical' : pm > 60 ? 'busy' : 'normal');

function Readings({ item }) {
  const flags = item.out_of_range || [];
  return <div className="us-kpis">{MAIN.filter(([key]) => item.reading[key] != null).map(([key, label, unit, digits]) => {
    if (flags.includes(key)) return <div key={key} className="panel"><small>{label}</small><b>Sensor fault</b><span>Sent {formatNumber(item.reading[key])}, beyond what this sensor can measure</span></div>;
    const band = key === 'pm25_ug_m3' ? aqiBand(subIndex('PM2.5', item.reading[key])) : null;
    return <div key={key} className="panel" style={band ? { borderLeft: `5px solid ${band.color}` } : undefined}><small>{label}</small><b>{formatNumber(item.reading[key], digits)}</b><span>{unit}{band ? ` · ${band.name}` : ''}</span></div>;
  })}</div>;
}

export default function FieldLivePage() {
  const { section } = useParams();
  const [devices, setDevices] = useState(null);
  const [failed, setFailed] = useState(false);
  const [history, setHistory] = useState([]);
  const [replay, setReplay] = useState(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    let alive = true, timer;
    const load = async () => {
      let wait = 5000;
      if (!document.hidden) {
        try { const data = await api.get('/iot/latest', QUIET); if (!alive) return; const list = data.devices || []; setDevices(list); setFailed(false); if (!list.some((item) => item.online)) wait = 20000; }
        catch { if (!alive) return; setFailed(true); setDevices((old) => old || []); wait = 20000; }
      }
      timer = window.setTimeout(load, wait);
    };
    load();
    api.get('/iot/history', QUIET).then((data) => { if (alive) setHistory(data.readings || []); }).catch(() => {});
    api.get('/iot/replay', { timeoutMs: 15000, fallbackGraceMs: 0 }).then((data) => { if (alive && data.available) setReplay(data); }).catch(() => {});
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);
  const last = replay ? replay.readings.length - 1 : 0;
  useEffect(() => {
    if (!playing) return undefined;
    const timer = window.setInterval(() => setStep((old) => Math.min(last, old + 1)), 350);
    return () => window.clearInterval(timer);
  }, [playing, last]);
  useEffect(() => { if (playing && step >= last) setPlaying(false); }, [step, last, playing]);

  // Boards named TEST-… are for the bench, not the street.
  const real = (devices || []).filter((item) => !/^test/i.test(item.device_id));
  const online = real.filter((item) => item.online), latest = online[0] || real[0] || null;
  const position = latest && (located(latest) ? { latitude: latest.reading.latitude, longitude: latest.reading.longitude, at: latest.received_at } : latest.last_position);
  const now = replay?.readings[step];
  const trail = useMemo(() => (replay?.readings || []).slice(0, step + 1).filter(located).map((item) => ({ lat: item.reading.latitude, lng: item.reading.longitude })), [replay, step]);
  const trailMarkers = (replay?.readings || []).slice(0, step + 1).filter((item, index) => located(item) && (index % 6 === 0 || index === step)).map((item, index) => ({ id: `r${index}`, lat: item.reading.latitude, lng: item.reading.longitude, kind: pmKind(item.reading.pm25_ug_m3), title: `PM2.5 ${formatNumber(item.reading.pm25_ug_m3)} µg/m³`, description: formatTime(item.received_at) }));

  const lastReadings = latest && <section key="latest"><h3 className="us-section-title">{online.length ? 'Live readings' : `Last readings, ${formatDateTime(latest.received_at)}`}</h3>
        {latest.out_of_range?.length > 0 && <div className="notice"><AlertTriangle size={16}/>Some values are outside what the sensor can physically measure, so we show them as faults and leave them out of maps.</div>}
        <Readings item={latest}/>
        <div className="panel us-map-panel us-gap"><CityMap zoom={15} markers={position ? [{ id: 'device', lat: position.latitude, lng: position.longitude, title: latest.device_id, description: `Position from ${formatDateTime(position.at)}`, kind: 'here' }] : []}/><p className="us-pad us-muted">{position ? `Position from ${formatDateTime(position.at)}.` : 'No GPS position has been shared yet. GPS needs open sky, so it rarely works indoors.'}</p></div>
      </section>;
  const recording = replay && now && <section className="panel" id="replay" key="replay">
        <div className="panel-head"><div><h3>Replay a real recording</h3><p className="us-muted">{replay.total_readings} readings from {replay.device_id}, {formatDateTime(replay.started_at)} to {formatTime(replay.ended_at)}. This is not live.</p></div><button className="primary" type="button" onClick={() => { if (step >= last) setStep(0); setPlaying(!playing); }}>{playing ? <Pause size={16}/> : <Play size={16}/>}{playing ? 'Pause' : 'Play'}</button></div>
        <input className="us-slider" type="range" min="0" max={last} value={step} onChange={(event) => { setStep(Number(event.target.value)); setPlaying(false); }} aria-label="Reading" aria-valuetext={formatTime(now.received_at)}/>
        <div className="us-pad"><p><b>{formatTime(now.received_at)}</b></p><Readings item={now}/></div>
        {replay.has_gps && <div className="us-map-panel"><CityMap markers={trailMarkers} route={trail} zoom={15}/><div className="us-map-legend"><span><i className="us-dot us-dot-normal"/>PM2.5 up to 60</span><span><i className="us-dot us-dot-busy"/>61 to 90</span><span><i className="us-dot us-dot-critical"/>Above 90</span></div></div>}
      </section>;

  return <div className="us-page">
    <PageIntro title="Sensor Network" description="Readings from our own ESP32 node: SPS30 dust sensor, CO₂, temperature and GPS." action={<Link className="utility" to="/authority/iot-advanced"><Settings2 size={15}/>Device setup</Link>}/>
    {!devices ? <section className="panel us-pad"><InlineLoadingIndicator label="Checking the sensors…"/></section> : <>
      <div className={`us-device-status ${online.length ? 'is-on' : ''}`} role="status"><RadioTower size={19}/><span>{failed ? <><b>Our server isn’t answering.</b> We’ll keep trying.</> : online.length ? <><b>{online.map((item) => item.device_id).join(', ')} is sending live readings.</b> Last one {formatAgo(online[0].received_at)}.</> : latest ? <><b>The sensor is switched off right now.</b> Its last reading was {formatDateTime(latest.received_at)}.{replay ? ' You can replay a real recording below.' : ''}</> : <><b>No sensor has sent data yet.</b> Readings appear here as soon as one does.</>}</span></div>
      {/* With the sensor off, a good recording comes before whatever it sent last. */}
      {online.length ? [lastReadings, recording] : [recording, lastReadings]}
      {history.length > 0 && <details className="panel us-fold" open={section === 'history'}><summary>Last {history.length} readings</summary><div className="us-scroll"><table className="us-table"><thead><tr><th>Time</th><th>PM2.5</th><th>PM10</th><th>Speed</th><th>GPS</th></tr></thead><tbody>{history.map((item, index) => <tr key={index}><td>{formatDateTime(item.received_at)}</td>{['pm25_ug_m3', 'pm10_ug_m3'].map((key) => <td key={key}>{item.out_of_range?.includes(key) ? 'Fault' : formatNumber(item.reading[key])}</td>)}<td>{formatNumber(item.reading.speed_kmh)}</td><td>{item.reading.gps_fix ? 'Yes' : 'No'}</td></tr>)}</tbody></table></div></details>}
      {latest && <details className="panel us-fold"><summary>Technical details of {latest.device_id}</summary><table className="us-table"><tbody>{MORE.map(([key, label]) => <tr key={key}><td>{label}</td><td>{plain(latest.reading[key])}</td></tr>)}</tbody></table></details>}
      <details className="panel us-fold" open={section === 'connect'}><summary>Connect a sensor</summary><div className="us-pad"><p>The node sends one JSON reading at a time to:</p><p><code>{API_BASE_URL.startsWith('http') ? API_BASE_URL : `${window.location.origin}${API_BASE_URL}`}/iot/telemetry</code></p><p>with the headers <code>X-Device-ID</code> and <code>X-Ingestion-Key</code>. The key is in the server’s settings, never in this page. The firmware is in the <code>hardware</code> folder of the project.</p></div></details>
    </>}
  </div>;
}
