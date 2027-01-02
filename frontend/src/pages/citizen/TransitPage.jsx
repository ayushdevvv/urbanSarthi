import { useEffect, useId, useMemo, useState } from 'react';
import { ArrowUpDown, Bus, Footprints, LocateFixed, Navigation, Train, TramFront } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import { ErrorNotice } from '../../components/shared/Toast.jsx';
import { useApp } from '../../context/AppContext.jsx';
import { api } from '../../services/api/client.js';
import { metroStations, planMetroJourney } from '../../services/metroPlanner.js';
import { locateMe } from '../../services/places.js';
import { formatDistance } from '../../utils/format.js';

const METRO_CITIES = { delhi: 'delhi', lucknow: 'lucknow' };
// Cities whose metro is real but not in our line map. Showing another city's planner there only misleads.
const OTHER_METROS = { kanpur: true, mumbai: true };

function Journey({ journey }) {
  return <article className="us-journey">
    <header><span>{journey.label}</span><b>{journey.minutes} min</b><small>{journey.stops} stops · {journey.changes === 0 ? 'no change' : journey.changes === 1 ? '1 change' : `${journey.changes} changes`}</small></header>
    <ol>{journey.legs.map((leg, index) => leg.kind === 'walk'
      ? <li key={index} className="is-walk"><Footprints size={16}/><span><b>Walk to {leg.to}</b><small>about {leg.minutes} min</small></span></li>
      : <li key={index} style={{ '--line': leg.color }}><i/><span><b>{leg.from}</b><small>{index > 0 ? 'Change to ' : ''}{leg.line} towards {leg.towards} · {leg.stops} {leg.stops === 1 ? 'stop' : 'stops'}, {leg.minutes} min</small>{leg.stations.length > 2 && <details><summary>See stations</summary><p>{leg.stations.join(' → ')}</p></details>}</span></li>)}
      <li className="is-end"><i/><span><b>{journey.legs.at(-1).to}</b></span></li></ol>
  </article>;
}

export default function TransitPage() {
  const { city } = useApp();
  const listId = useId();
  const metroCity = METRO_CITIES[city.id] || 'delhi';
  const defaults = city.metro || ['Rajiv Chowk', 'Akshardham'];
  const [from, setFrom] = useState(defaults[0]);
  const [to, setTo] = useState(defaults[1]);
  const [asked, setAsked] = useState(defaults);
  const result = useMemo(() => planMetroJourney(asked[0], asked[1], metroCity), [asked, metroCity]);
  const stations = useMemo(() => metroStations.filter((item) => item.city === metroCity).map((item) => item.name).sort(), [metroCity]);

  const [point, setPoint] = useState({ latitude: city.latitude, longitude: city.longitude, label: city.name });
  const [kind, setKind] = useState('all');
  const [near, setNear] = useState({ busy: true, stops: [], routes: [], error: '' });
  const [retry, setRetry] = useState(0);
  const [locating, setLocating] = useState(false);
  useEffect(() => {
    let alive = true;
    setNear((old) => ({ ...old, busy: true, error: '' }));
    api.get(`/transit/nearby?latitude=${point.latitude}&longitude=${point.longitude}&radius_m=1500`, { timeoutMs: 22000, fallbackGraceMs: 0 })
      .then((data) => { if (alive) setNear({ busy: false, stops: data.stops || [], routes: data.routes || [], error: '' }); })
      .catch(() => { if (alive) setNear({ busy: false, stops: [], routes: [], error: 'Nearby stops aren’t loading right now.' }); });
    return () => { alive = false; };
  }, [point, retry]);
  async function useHere() { setLocating(true); try { setPoint(await locateMe()); } catch (err) { setNear((old) => ({ ...old, error: err.message })); } finally { setLocating(false); } }
  const stops = near.stops.filter((stop) => kind === 'all' || (kind === 'metro' ? stop.mode !== 'bus' : stop.mode === 'bus')).slice(0, 12);
  const buses = near.routes.filter((route) => route.mode === 'bus').slice(0, 10);

  return <div className="us-page">
    <PageIntro title="Metro and bus" description={METRO_CITIES[city.id] ? `Plan a ${city.name} Metro trip and find stops around you.` : `Find metro, rail and bus stops around you in ${city.name}.`}/>
    {METRO_CITIES[city.id] ? <section className="panel us-metro">
      <form onSubmit={(event) => { event.preventDefault(); setAsked([from, to]); }}>
        <div className="us-place"><label htmlFor={`${listId}-from`}>From station</label><input id={`${listId}-from`} list={listId} value={from} onChange={(event) => setFrom(event.target.value)} required/></div>
        <button type="button" className="icon-btn" aria-label="Swap stations" onClick={() => { setFrom(to); setTo(from); setAsked([to, from]); }}><ArrowUpDown size={17}/></button>
        <div className="us-place"><label htmlFor={`${listId}-to`}>To station</label><input id={`${listId}-to`} list={listId} value={to} onChange={(event) => setTo(event.target.value)} required/></div>
        <datalist id={listId}>{stations.map((name) => <option key={name} value={name}/>)}</datalist>
        <button className="primary" type="submit"><TramFront size={16}/>Plan metro trip</button>
      </form>
      {result.options.length ? <div className="us-journeys">{result.options.map((journey) => <Journey key={journey.label} journey={journey}/>)}</div> : <p className="us-pad" role="alert">{result.reason} Pick a station from the list.</p>}
      <p className="us-pad us-muted">Times are estimates from the line map: about 2 minutes a stop, 5 for each change and 3 to board. Check the last train and fare with the metro operator.</p>
    </section> : <section className="panel us-pad"><p><b>{OTHER_METROS[city.id] ? `The ${city.name} metro isn’t in our planner yet.` : `${city.name} has no metro.`}</b> {OTHER_METROS[city.id] ? 'Google Maps can plan it for you. ' : ''}Our planner covers Lucknow and Delhi: choose one of them as your city at the top to use it.</p>{OTHER_METROS[city.id] && <a className="utility" href={`https://www.google.com/maps/dir/?api=1&origin=${city.latitude},${city.longitude}&travelmode=transit`} target="_blank" rel="noreferrer"><Navigation size={15}/>Plan in Google Maps</a>}</section>}
    <section className="panel">
      <div className="panel-head"><h3>Stops near {point.label}</h3><button type="button" className="utility" onClick={useHere} disabled={locating}><LocateFixed size={15}/>{locating ? 'Finding you…' : 'Use my location'}</button></div>
      <div className="us-chips" role="group" aria-label="Kind of stop">{[['all', 'All'], ['metro', 'Metro and rail'], ['bus', 'Bus']].map(([id, label]) => <button key={id} type="button" aria-pressed={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>{label}</button>)}</div>
      <div className="us-traffic-layout us-stops">
        <div>{near.error && <div className="us-pad"><ErrorNotice message={near.error} onRetry={() => setRetry(retry + 1)}/></div>}
          {near.busy ? <p className="us-pad us-muted" role="status">Looking for stops…</p> : stops.length ? <ul className="us-roads">{stops.map((stop) => <li key={stop.id}>{stop.mode === 'bus' ? <Bus size={17}/> : <Train size={17}/>}<span className="us-road-name"><b>{stop.name}</b><small>{{ metro: 'Metro', rail: 'Railway station', tram: 'Tram', bus: 'Bus stop' }[stop.mode]}</small></span><span className="us-road-speed"><b>{formatDistance(stop.distance_meters)}</b><small><a href={`https://www.google.com/maps/dir/?api=1&destination=${stop.latitude},${stop.longitude}&travelmode=walking`} target="_blank" rel="noreferrer"><Navigation size={12}/> Walk</a></small></span></li>)}</ul> : !near.error && <p className="us-pad us-muted">No stops of this kind are mapped within 1.5 km.</p>}
          {buses.length > 0 && kind !== 'metro' && <p className="us-pad us-muted"><b>Bus routes passing here:</b> {[...new Set(buses.map((route) => route.short_name || route.long_name))].join(', ')}</p>}
        </div>
        <div className="us-map-panel"><CityMap zoom={14} markers={[{ id: 'here', lat: point.latitude, lng: point.longitude, title: point.label, kind: 'here' }, ...stops.map((stop) => ({ id: stop.id, lat: stop.latitude, lng: stop.longitude, title: stop.name, description: formatDistance(stop.distance_meters), kind: stop.mode === 'bus' ? 'busy' : 'normal' }))]}/></div>
      </div>
    </section>
  </div>;
}
