import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, LocateFixed, Navigation, RefreshCw, Search } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import PlaceField from '../../components/shared/PlaceField.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { ErrorNotice } from '../../components/shared/Toast.jsx';
import { useApp } from '../../context/AppContext.jsx';
import { findPlace, locateMe } from '../../services/places.js';
import { loadNearbyRoads } from '../../services/nearbyRoads.js';
import { formatDistance, formatTime } from '../../utils/format.js';

const STATUS = { Closed: ['Closed', 'critical', 0], Heavy: ['Heavy', 'critical', 1], Slow: ['Slow', 'busy', 2], Moving: ['Moving', 'normal', 3] };

export default function TrafficInfoPage() {
  const { city } = useApp();
  const [query, setQuery] = useState(city.label);
  const [place, setPlace] = useState({ latitude: city.latitude, longitude: city.longitude, label: city.label });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('load');
  const [error, setError] = useState('');
  const turn = useRef(0);

  const load = useCallback(async (point) => {
    const mine = ++turn.current;
    setBusy('load'); setError(''); setPlace(point);
    try { const next = await loadNearbyRoads(point); if (mine === turn.current) setResult(next); }
    catch (err) { if (mine === turn.current) { setResult(null); setError(err.message); } }
    finally { if (mine === turn.current) setBusy(''); }
  }, []);
  useEffect(() => { load({ latitude: city.latitude, longitude: city.longitude, label: city.label }); }, [city, load]);
  async function run(kind, finder) {
    setBusy(kind); setError('');
    try { const point = await finder(); setQuery(point.label); await load(point); } catch (err) { setError(err.message); setBusy(''); }
  }

  const roads = [...(result?.roads || [])].sort((a, b) => (STATUS[a.status]?.[2] ?? 9) - (STATUS[b.status]?.[2] ?? 9) || a.distance_meters - b.distance_meters);
  const measured = roads.filter((road) => road.current_speed_kmph != null);
  const slow = measured.filter((road) => road.status !== 'Moving').length;
  const markers = [{ id: 'here', lat: place.latitude, lng: place.longitude, title: place.label, kind: 'here' }, ...roads.map((road) => ({ id: road.id, lat: road.latitude, lng: road.longitude, title: road.road_name, description: road.current_speed_kmph != null ? `${STATUS[road.status]?.[0]}, ${Math.round(road.current_speed_kmph)} km/h` : 'No live speed', kind: STATUS[road.status]?.[1] || 'none' }))];

  return <div className="us-page">
    <PageIntro title="Traffic near you" description="How fast the main roads within 2.5 km are moving right now." action={<button className="utility" type="button" onClick={() => load(place)} disabled={Boolean(busy)}><RefreshCw size={15} className={busy === 'load' ? 'us-spin' : ''}/>Refresh</button>}/>
    <form className="panel us-search" onSubmit={(event) => { event.preventDefault(); run('search', () => findPlace(query, city)); }}>
      <PlaceField label="Place" value={query} onChange={setQuery} placeholder="Area, landmark or address"/>
      <button className="primary" type="submit" disabled={Boolean(busy)}><Search size={16}/>{busy === 'search' ? 'Searching…' : 'Show traffic'}</button>
      <button className="utility" type="button" onClick={() => run('locate', locateMe)} disabled={Boolean(busy)}><LocateFixed size={16}/>{busy === 'locate' ? 'Finding you…' : 'Use my location'}</button>
    </form>
    <ErrorNotice message={error} onRetry={() => load(place)}/>
    <div className="us-traffic-layout">
      <section className={`panel ${busy === 'load' && result ? 'us-dim' : ''}`} aria-busy={busy === 'load'}>
        <div className="panel-head"><h3>{!result ? 'Roads nearby' : measured.length ? (slow ? `${slow} of ${measured.length} roads are slow` : `All ${measured.length} roads are moving`) : 'Main roads nearby'}</h3>{result && <span className="us-muted">{formatTime(result.at)}</span>}</div>
        {!result && busy ? <div className="us-pad"><InlineLoadingIndicator label="Checking nearby roads…"/></div> : <ul className="us-roads">{roads.map((road) => {
          const status = STATUS[road.status];
          return <li key={road.id}><span className={`us-dot us-dot-${status?.[1] || 'none'}`} aria-hidden="true"/><span className="us-road-name"><b>{road.road_name}</b><small>{formatDistance(road.distance_meters)} away</small></span>{road.current_speed_kmph != null ? <span className="us-road-speed"><b>{road.status === 'Closed' ? 'Closed' : `${Math.round(road.current_speed_kmph)} km/h`}</b><small>{status?.[0]}{road.free_flow_speed_kmph ? `, usually ${Math.round(road.free_flow_speed_kmph)}` : ''}</small></span> : <span className="us-road-speed"><small>No live speed</small></span>}</li>;
        })}</ul>}
        {result && !measured.length && <p className="us-pad us-muted">Live speeds aren’t available here right now. You can still <a href={`https://www.google.com/maps/@${place.latitude},${place.longitude},15z/data=!5m1!1e1`} target="_blank" rel="noreferrer">see traffic on Google Maps <ExternalLink size={12}/></a>.</p>}
      </section>
      <section className="panel us-map-panel"><CityMap markers={markers} zoom={14}/><div className="us-map-legend"><span><i className="us-dot us-dot-critical"/>Heavy or closed</span><span><i className="us-dot us-dot-busy"/>Slow</span><span><i className="us-dot us-dot-normal"/>Moving</span><span><i className="us-dot us-dot-none"/>No live speed</span></div></section>
    </div>
    <Link className="us-next" to="/citizen" state={{ to: place.label }}><Navigation size={16}/>Find a route to {place.label}</Link>
  </div>;
}
