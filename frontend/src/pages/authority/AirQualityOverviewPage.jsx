import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock3, RefreshCw } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { AqiScale, HourlyPm } from '../../components/shared/AqiPanels.jsx';
import { ErrorNotice } from '../../components/shared/Toast.jsx';
import { CITIES, useApp } from '../../context/AppContext.jsx';
import { api } from '../../services/api/client.js';
import { bestOutdoorHours, loadAirReport } from '../../services/airQuality.js';
import { formatAgo, formatDateTime, formatDistance, formatNumber, formatTime } from '../../utils/format.js';

const STAFF_ACTIONS = [
  'No special action. Keep routine road sweeping.',
  'Sweep and sprinkle dusty roads. Check that building sites keep dust covered.',
  'Sprinkle water on main roads. Step up checks on building dust and waste burning.',
  'Stop open burning, sprinkle main roads daily, and keep heavy vehicles off the busiest roads at peak hours.',
  'Warn schools and hospitals. Restrict building work and diesel trucks, following the city’s air plan.',
  'Emergency measures: health alert, building work and truck entry stopped, outdoor school activity paused.',
];

export default function AirQualityOverviewPage() {
  const { city, setCity } = useApp();
  const [reports, setReports] = useState({});
  const [busy, setBusy] = useState(true);
  const [stations, setStations] = useState([]);
  const load = useCallback(async () => {
    setBusy(true);
    await Promise.all(Object.values(CITIES).map(async (item) => {
      try { const report = await loadAirReport(item.latitude, item.longitude); setReports((old) => ({ ...old, [item.id]: report })); }
      catch (err) { setReports((old) => ({ ...old, [item.id]: { error: err.message } })); }
    }));
    setBusy(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let alive = true; setStations([]);
    api.get(`/aqi/nearby?latitude=${city.latitude}&longitude=${city.longitude}&radius_km=20`, { timeoutMs: 12000, fallbackGraceMs: 0 }).then((data) => { if (alive) setStations((data.stations || []).filter((row) => row.station?.aqi != null).slice(0, 6)); }).catch(() => {});
    return () => { alive = false; };
  }, [city]);
  const report = reports[city.id]?.aqi != null ? reports[city.id] : null;
  const hours = report ? bestOutdoorHours(report.forecast) : null;
  const bandIndex = report ? Math.max(0, [50, 100, 200, 300, 400, 500].findIndex((limit) => report.aqi <= limit)) : 0;
  const ranked = Object.values(CITIES).map((item) => ({ item, report: reports[item.id] })).sort((a, b) => (b.report?.aqi ?? -1) - (a.report?.aqi ?? -1));

  return <div className="us-page">
    <PageIntro title="Air Quality" description="Indian AQI today, the next 24 hours, and what the city team should do." action={<button className="utility" type="button" onClick={load} disabled={busy}><RefreshCw size={15} className={busy ? 'us-spin' : ''}/>Refresh</button>}/>
    <div className="us-chips" role="group" aria-label="City">{ranked.map(({ item, report: row }) => <button key={item.id} type="button" aria-pressed={city.id === item.id} className={city.id === item.id ? 'on' : ''} onClick={() => setCity(item.id)}>{row?.band && <i className="us-dot" style={{ background: row.band.color }}/>}{item.name}{row?.aqi != null && <b>{row.aqi}</b>}</button>)}</div>
    {!report ? busy ? <section className="panel us-pad"><InlineLoadingIndicator label="Checking the air…"/></section> : <ErrorNotice message={reports[city.id]?.error} onRetry={load}/> : <>
      {report.savedAt && <div className="notice"><Clock3 size={15}/>The air service isn’t answering. These are saved values from {formatDateTime(report.savedAt)}.</div>}
      <section className="panel us-air-now" style={{ '--band': report.band.color, '--band-text': report.band.text }}>
        <div className="us-air-number"><small>AQI in {city.name}</small><strong>{report.aqi}</strong><b>{report.band.name}</b><span>Mainly {report.main} · {formatTime(report.updatedAt)}</span></div>
        <div className="us-air-advice"><h3>For the city team</h3><p>{STAFF_ACTIONS[bandIndex]}</p>{hours && <div className="us-best-hours"><p><Clock3 size={16}/><span>Worst hour ahead: <b>{formatTime(hours.worst.time)}</b> <small>PM2.5 {Math.round(hours.worst.pm25)} µg/m³</small></span></p></div>}</div>
      </section>
      <AqiScale aqi={report.aqi}/>
      <section className="panel"><div className="panel-head"><h3>Next 24 hours</h3><span className="us-muted">PM2.5 each hour, µg/m³</span></div><div className="us-pad"><HourlyPm forecast={report.forecast}/></div></section>
      <section className="us-grid-2">
        <div className="panel"><div className="panel-head"><h3>Which pollutant sets the AQI</h3></div><div className="us-bars">{Object.entries(report.parts).sort((a, b) => b[1] - a[1]).map(([name, value]) => <div key={name}><span>{name}</span><i><em style={{ width: `${Math.min(100, value / 5)}%` }}/></i><b>{value}</b></div>)}</div></div>
        <div className="panel"><div className="panel-head"><h3>Ground sensors nearby</h3><Link className="us-link" to="/authority/iot">Sensor Network</Link></div>{stations.length ? <ul className="us-roads">{stations.map(({ station, distance_meters: metres }) => <li key={station.id}><span className="us-road-name"><b>{station.station_name || 'Station'}</b><small>{formatDistance(metres)} away · {formatAgo(station.observed_at)}</small></span><span className="us-road-speed"><b>{formatNumber(station.aqi)}</b><small>AQI</small></span></li>)}</ul> : <p className="us-pad us-muted">No ground station near {city.name} has reported to us recently. The numbers above come from a satellite-based model.</p>}</div>
      </section>
      <div className="panel us-map-panel"><CityMap zoom={5} markers={ranked.filter(({ report: row }) => row?.aqi != null).map(({ item, report: row }) => ({ id: item.id, lat: item.latitude, lng: item.longitude, title: `${item.name}: AQI ${row.aqi}`, description: row.band.name, kind: row.aqi > 200 ? 'critical' : row.aqi > 100 ? 'busy' : 'normal' }))}/></div>
      <details className="us-about"><summary>How this is worked out</summary><p>CPCB’s National AQI from 24-hour averages. Pollutant levels come from the Copernicus atmosphere model through Open-Meteo, which covers areas of about 40 km. Suggested actions follow the spirit of graded response plans; the city’s own plan always comes first.</p></details>
    </>}
  </div>;
}
