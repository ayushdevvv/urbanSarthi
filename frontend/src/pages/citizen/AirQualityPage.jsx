import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock3, LocateFixed, RefreshCw, Search, ShieldAlert, ThumbsUp } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import PlaceField from '../../components/shared/PlaceField.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { AqiScale, HourlyPm } from '../../components/shared/AqiPanels.jsx';
import { ErrorNotice } from '../../components/shared/Toast.jsx';
import { useApp } from '../../context/AppContext.jsx';
import { bestOutdoorHours, loadAirReport } from '../../services/airQuality.js';
import { findPlace, locateMe } from '../../services/places.js';
import { formatDateTime, formatNumber, formatTime } from '../../utils/format.js';

const POLLUTANTS = [['PM2.5', 'pm25', 'Fine dust and smoke, goes deep into the lungs'], ['PM10', 'pm10', 'Road and building dust'], ['NO₂', 'no2', 'Mostly from vehicle exhaust'], ['O₃', 'o3', 'Forms on hot, sunny days']];

export default function AirQualityPage() {
  const { city } = useApp();
  const [query, setQuery] = useState(city.label);
  const [place, setPlace] = useState({ latitude: city.latitude, longitude: city.longitude, label: city.label });
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState('load');
  const [error, setError] = useState('');
  const turn = useRef(0);

  const load = useCallback(async (point) => {
    const mine = ++turn.current;
    setBusy('load'); setError('');
    try { const next = await loadAirReport(point.latitude, point.longitude); if (mine === turn.current) { setReport(next); setPlace(point); } }
    catch (err) { if (mine === turn.current) setError(err.message); }
    finally { if (mine === turn.current) setBusy(''); }
  }, []);
  useEffect(() => { load({ latitude: city.latitude, longitude: city.longitude, label: city.label }); }, [city, load]);

  async function run(kind, finder) {
    setBusy(kind); setError('');
    try { const point = await finder(); setQuery(point.label); await load(point); } catch (err) { setError(err.message); setBusy(''); }
  }
  const hours = report ? bestOutdoorHours(report.forecast) : null;

  return <div className="us-page">
    <PageIntro title="Air quality" description="Today’s air where you are, what it means for your health, and the best hours to go out." action={<button className="utility" type="button" onClick={() => load(place)} disabled={Boolean(busy)}><RefreshCw size={15} className={busy === 'load' ? 'us-spin' : ''}/>Refresh</button>}/>
    <form className="panel us-search" onSubmit={(event) => { event.preventDefault(); run('search', () => findPlace(query, city)); }}>
      <PlaceField label="Place" value={query} onChange={setQuery} placeholder="City, area or address"/>
      <button className="primary" type="submit" disabled={Boolean(busy)}><Search size={16}/>{busy === 'search' ? 'Searching…' : 'Check air'}</button>
      <button className="utility" type="button" onClick={() => run('locate', locateMe)} disabled={Boolean(busy)}><LocateFixed size={16}/>{busy === 'locate' ? 'Finding you…' : 'Use my location'}</button>
    </form>
    <ErrorNotice message={error} onRetry={() => load(place)}/>
    {!report && busy && <section className="panel us-pad"><InlineLoadingIndicator label="Checking the air…"/></section>}
    {report && <>
      {report.savedAt && <div className="notice"><Clock3 size={15}/>The air service isn’t answering. These are saved values from {formatDateTime(report.savedAt)}.</div>}
      <section className="panel us-air-now" style={{ '--band': report.band.color, '--band-text': report.band.text }}>
        <div className="us-air-number"><small>AQI in {place.label}</small><strong>{report.aqi}</strong><b>{report.band.name}</b><span>Mainly {report.main} · {formatTime(report.updatedAt)}</span></div>
        <div className="us-air-advice"><h3>What to do</h3><p>{report.band.advice}</p><span className="us-mask"><ShieldAlert size={16}/>{report.band.mask}</span>
          {hours && <div className="us-best-hours"><p><ThumbsUp size={16}/><span>Cleanest around <b>{formatTime(hours.best.time)}</b> <small>PM2.5 {Math.round(hours.best.pm25)}</small></span></p><p><Clock3 size={16}/><span>Dirtiest around <b>{formatTime(hours.worst.time)}</b> <small>PM2.5 {Math.round(hours.worst.pm25)}</small></span></p></div>}
        </div>
      </section>
      <AqiScale aqi={report.aqi}/>
      <section className="panel"><div className="panel-head"><h3>Next 24 hours</h3><span className="us-muted">PM2.5 each hour, µg/m³</span></div><div className="us-pad"><HourlyPm forecast={report.forecast}/></div></section>
      <section className="us-grid-2">
        <div className="panel"><div className="panel-head"><h3>What is in the air now</h3></div><div className="us-pollutants">{POLLUTANTS.map(([name, key, meaning]) => <div key={key}><span><b>{name}</b><small>{meaning}</small></span><strong>{formatNumber(report.pollutants[key])} <small>µg/m³</small></strong></div>)}</div></div>
        <div className="panel us-map-panel"><CityMap markers={[{ id: 'air', lat: place.latitude, lng: place.longitude, title: place.label, description: `AQI ${report.aqi} · ${report.band.name}`, kind: report.aqi > 200 ? 'critical' : report.aqi > 100 ? 'busy' : 'normal' }]} zoom={12}/></div>
      </section>
      <details className="us-about"><summary>How this is worked out</summary><p>We use India’s official AQI scale (CPCB): a 24-hour average, where the worst pollutant sets the number. Pollutant levels come from the Copernicus atmosphere model through Open-Meteo. It covers areas of about 40 km, so your street can be better or worse. {report.usAqi != null && `On the US scale this is ${Math.round(report.usAqi)}.`} This is general guidance, not medical advice.</p></details>
    </>}
  </div>;
}
