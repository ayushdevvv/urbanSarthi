import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Pause, Play, RadioTower, Settings2 } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { api } from '../../services/api/client.js';
import { aqiBand, subIndex } from '../../services/cpcb.js';
import { formatDate, formatDateTime, formatExactTime, formatNumber, formatTime } from '../../utils/format.js';

const MAIN = [['pm25_ug_m3', 'PM2.5', 'µg/m³', 0], ['pm10_ug_m3', 'PM10', 'µg/m³', 0], ['co2_ppm', 'CO₂', 'ppm', 0], ['temperature_c', 'Temperature', '°C', 1], ['humidity_pct', 'Humidity', '%', 0], ['speed_kmh', 'Speed', 'km/h', 0]];
// Everything the node sends, shown at the top of the page. Only the GPS module's internal byte and error counters are left out.
const AIR = [['pm25_ug_m3', 'PM2.5', 'µg/m³', 1], ['pm10_ug_m3', 'PM10', 'µg/m³', 1], ['pm1_ug_m3', 'PM1', 'µg/m³', 1], ['pm4_ug_m3', 'PM4', 'µg/m³', 1], ['co2_ppm', 'CO₂', 'ppm', 0], ['temperature_c', 'Temperature', '°C', 1], ['humidity_pct', 'Humidity', '%', 0], ['particle_size_um', 'Typical particle size', 'µm', 2]];
const COUNTS = [['nc05_cm3', 'Up to 0.5 µm'], ['nc1_cm3', 'Up to 1 µm'], ['nc25_cm3', 'Up to 2.5 µm'], ['nc4_cm3', 'Up to 4 µm'], ['nc10_cm3', 'Up to 10 µm']].map(([key, label]) => [key, label, 'per cm³', 0]);
const GPS = [['speed_kmh', 'Speed', 'km/h', 1], ['altitude_m', 'Height above sea level', 'm', 0], ['course_deg', 'Direction', '°', 0], ['satellites_used', 'Satellites', 'in use', 0], ['hdop', 'GPS accuracy (HDOP)', 'lower is better', 1]];
const DEVICE = [['sps30_status', 'Dust sensor (SPS30)'], ['co2_status', 'CO₂ sensor (MH-Z19C)'], ['dht_status', 'Temperature sensor (DHT11)'], ['wifi_connected', 'Wi-Fi'], ['uptime_s', 'Running for'], ['sample_id', 'Reading number']];
const STATES = { OK: 'Working', WARMING_UP: 'Warming up', INVALID_RESPONSE: 'Not answering', TIMEOUT: 'Not answering', READ_FAILED: 'Not answering', RECOVERY_PENDING: 'Restarting' };
// NO_DATA: the GPS module itself has gone quiet (a loose wire, usually). NO_FIX: it works but sees too few satellites.
const GPS_STATES = { FIX: ['Working'], NO_FIX: ['No signal', 'Needs open sky'], NO_DATA: ['No data', 'GPS module is silent, check its wires'] };
// The MH-Z19C cannot show anything below 400 ppm, so 400 means “400 or less”.
const CO2_FLOOR = 400;
const atFloor = (key, value) => key === 'co2_ppm' && value <= CO2_FLOOR;
const QUIET = { timeoutMs: 9000, fallbackGraceMs: 0 };
const located = (item) => typeof item?.reading?.latitude === 'number' && typeof item?.reading?.longitude === 'number';
const words = (key, value) => {
  if (value == null || value === '') return 'Not sent';
  if (key === 'wifi_connected') return value ? 'Connected' : 'Off';
  if (key === 'uptime_s') { const minutes = Math.floor(value / 60); return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`; }
  return STATES[value] || (typeof value === 'number' ? formatNumber(value) : String(value).replaceAll('_', ' '));
};
// When the sensor took the reading, by the node's own clock. If that clock is missing or wrong, the moment our server got it.
const takenAt = (item) => {
  const own = item.reading.timestamp_utc, gap = Date.parse(item.received_at) - Date.parse(own || '');
  return Math.abs(gap) < 120000 ? own : item.received_at;
};
/** Adds readings the list does not have yet. Newest on top, 100 at most. */
const newestFirst = (fresh, old) => {
  const id = (item) => `${item.device_id} ${item.received_at}`, known = new Set(old.map(id)), added = fresh.filter((item) => !known.has(id(item)));
  return added.length ? [...added, ...old].sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at)).slice(0, 100) : old;
};
const pmKind = (pm) => (pm == null ? 'none' : pm > 90 ? 'critical' : pm > 60 ? 'busy' : 'normal');

function Readings({ item }) {
  const flags = item.out_of_range || [];
  return <div className="us-kpis">{MAIN.filter(([key]) => item.reading[key] != null).map(([key, label, unit, digits]) => {
    if (flags.includes(key)) return <div key={key} className="panel"><small>{label}</small><b>Sensor fault</b><span>Sent {formatNumber(item.reading[key])}, beyond what this sensor can measure</span></div>;
    if (atFloor(key, item.reading[key])) return <div key={key} className="panel"><small>{label}</small><b>400 or less</b><span>ppm, the sensor’s minimum</span></div>;
    const band = key === 'pm25_ug_m3' ? aqiBand(subIndex('PM2.5', item.reading[key])) : null;
    return <div key={key} className="panel" style={band ? { borderLeft: `5px solid ${band.color}` } : undefined}><small>{label}</small><b>{formatNumber(item.reading[key], digits)}</b><span>{unit}{band ? ` · ${band.name}` : ''}</span></div>;
  })}</div>;
}

function Tile({ label, value, note, color }) {
  return <div className="panel" style={color ? { borderLeft: `5px solid ${color}` } : undefined}><small>{label}</small><b>{value}</b>{note && <span>{note}</span>}</div>;
}

function AllReadings({ item, position }) {
  const { reading, out_of_range: flags = [] } = item;
  const gpsOn = located(item);
  const [gpsState, gpsHelp] = gpsOn ? GPS_STATES.FIX : GPS_STATES[reading.gps_status === 'NO_DATA' ? 'NO_DATA' : 'NO_FIX'];
  const tiles = (list, missing = 'Not sent') => list.map(([key, label, unit, digits]) => {
    const value = reading[key];
    if (value == null) return <Tile key={key} label={label} value="–" note={missing}/>;
    if (flags.includes(key)) return <Tile key={key} label={label} value="Sensor fault" note={`Sent ${formatNumber(value)}, beyond what this sensor can measure`}/>;
    if (atFloor(key, value)) return <Tile key={key} label={label} value="400 or less" note="ppm, the sensor’s minimum"/>;
    const band = key === 'pm25_ug_m3' ? aqiBand(subIndex('PM2.5', value)) : null;
    return <Tile key={key} label={label} value={formatNumber(value, digits)} color={band?.color} note={band ? <>{unit} · <span>{band.name}</span></> : unit}/>;
  });
  // Indoors the antenna has no signal, so the last place it knew is shown with its date.
  const place = (key, label) => <Tile key={key} label={label} value={position ? position[key].toFixed(5) : '–'} note={position ? (gpsOn ? 'Now' : `Last known, ${formatDateTime(position.at)}`) : gpsState}/>;
  return <>
    <h4 className="us-reading-group">Air</h4><div className="us-kpis us-readings">{tiles(AIR)}</div>
    <h4 className="us-reading-group">GPS</h4><div className="us-kpis us-readings"><Tile label="GPS" value={gpsState} note={gpsHelp}/>{place('latitude', 'Latitude')}{place('longitude', 'Longitude')}{tiles(GPS, gpsState)}</div>
    <h4 className="us-reading-group">Number of dust particles</h4><div className="us-kpis us-readings">{tiles(COUNTS)}</div>
    <h4 className="us-reading-group">Sensor status</h4><div className="us-kpis us-readings">{DEVICE.map(([key, label]) => <Tile key={key} label={label} value={words(key, reading[key])}/>)}</div>
  </>;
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
    let alive = true, timer, turn = 0;
    const loadHistory = () => api.get('/iot/history', QUIET).then((data) => { if (alive) setHistory((old) => newestFirst(data.readings || [], old)); }).catch(() => {});
    // The node sends a reading about every 5 seconds. Asking every 3 shows each one without a page refresh.
    const load = async () => {
      const mine = ++turn;
      let wait = 5000;
      if (!document.hidden) {
        try {
          const data = await api.get('/iot/latest', { ...QUIET, cacheResponse: false });
          if (!alive || mine !== turn) return;
          const list = data.devices || [];
          setDevices(list); setFailed(false); setHistory((old) => (old.length ? newestFirst(list.filter((item) => item.online), old) : old));
          if (list.some((item) => item.online)) wait = 3000;
        } catch { if (!alive || mine !== turn) return; setFailed(true); setDevices((old) => old || []); }
      }
      timer = window.setTimeout(load, wait);
    };
    // Phones pause a page in the background, so catch up as soon as it is opened again.
    const wake = () => { if (document.hidden) return; window.clearTimeout(timer); load(); loadHistory(); };
    load(); loadHistory();
    document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake);
    api.get('/iot/replay', { timeoutMs: 15000, fallbackGraceMs: 0 }).then((data) => { if (alive && data.available) setReplay(data); }).catch(() => {});
    return () => { alive = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); };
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
        <AllReadings item={latest} position={position}/>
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
      <div className={`us-device-status ${online.length ? 'is-on' : ''}`} role="status"><RadioTower size={19}/><span>{failed ? <><b>Our server isn’t answering.</b> We’ll keep trying.</> : online.length ? <><b>{online.map((item) => item.device_id).join(', ')} is sending live readings.</b> Last reading taken at {formatExactTime(takenAt(online[0]))}.</> : latest ? <><b>The sensor is switched off right now.</b> Its last reading was {formatDate(takenAt(latest))}, {formatExactTime(takenAt(latest))}.{replay ? ' You can replay a real recording below.' : ''}</> : <><b>No sensor has sent data yet.</b> Readings appear here as soon as one does.</>}</span></div>
      {/* With the sensor off, a good recording comes before whatever it sent last. */}
      {online.length ? [lastReadings, recording] : [recording, lastReadings]}
      {history.length > 0 && <details className="panel us-fold" open={section === 'history'}><summary>Last {history.length} readings</summary><div className="us-scroll"><table className="us-table"><thead><tr><th>Time</th><th>PM2.5</th><th>PM10</th><th>Speed</th><th>GPS</th></tr></thead><tbody>{history.map((item) => <tr key={`${item.device_id} ${item.received_at}`}><td>{formatDateTime(item.received_at)}</td>{['pm25_ug_m3', 'pm10_ug_m3'].map((key) => <td key={key}>{item.out_of_range?.includes(key) ? 'Fault' : formatNumber(item.reading[key])}</td>)}<td>{formatNumber(item.reading.speed_kmh)}</td><td>{item.reading.gps_fix ? 'Yes' : 'No'}</td></tr>)}</tbody></table></div></details>}
    </>}
  </div>;
}
