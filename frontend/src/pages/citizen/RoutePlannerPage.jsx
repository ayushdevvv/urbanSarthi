import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowUpDown, Bookmark, BookmarkCheck, ExternalLink, Leaf, LocateFixed, Navigation, Phone, Wind } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import PlaceField from '../../components/shared/PlaceField.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import NearbyPlaces from '../../components/citizen/NearbyPlaces.jsx';
import { ErrorNotice } from '../../components/shared/Toast.jsx';
import { useApp } from '../../context/AppContext.jsx';
import { api } from '../../services/api/client.js';
import { findPlace, locateMe } from '../../services/places.js';
import { googleMapsUrl, measuredAir, planRoutes, preferencesFor, sortRoutes, VEHICLES } from '../../services/routeOptions.js';
import { formatCo2, formatDistance, formatArrival, formatDuration, formatTime } from '../../utils/format.js';

const COLORS = ['#1f8a62', '#3b6fb5', '#a8681f'];

export default function RoutePlannerPage() {
  const { city, notify } = useApp();
  const { state } = useLocation();
  const [fromText, setFromText] = useState(state?.from || city.trip[0]);
  const [toText, setToText] = useState(state?.to || city.trip[1]);
  const [vehicle, setVehicle] = useState(VEHICLES[state?.vehicle] ? state.vehicle : 'car');
  const [preference, setPreference] = useState('fastest');
  const [trip, setTrip] = useState(null);           // { from, to, vehicle, routes }
  const [selectedId, setSelectedId] = useState(null);
  const [saved, setSaved] = useState({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const gps = useRef(null);
  const turn = useRef(0);
  const results = useRef(null);

  const wanted = trip?.vehicle || vehicle;
  const order = VEHICLES[wanted].always || (preferencesFor(wanted).some(([id]) => id === preference) ? preference : 'fastest');
  const routes = useMemo(() => (trip ? sortRoutes(trip.routes, order) : []), [trip, order]);
  const selected = routes.find((route) => route.id === selectedId) || routes[0] || null;
  const fastest = routes.length ? Math.min(...routes.map((route) => route.duration_seconds)) : 0;

  async function search(scroll = true, changes = {}) {
    const mine = ++turn.current;
    const useVehicle = changes.vehicle || vehicle;
    setBusy('plan'); setError('');
    try {
      const from = gps.current && fromText === gps.current.label ? gps.current : await findPlace(fromText, city);
      const to = await findPlace(toText, city);
      if (Math.abs(from.latitude - to.latitude) + Math.abs(from.longitude - to.longitude) < 1e-5) throw new Error('Choose two different places.');
      const found = await planRoutes({ from, to, vehicle: useVehicle, preference });
      if (mine !== turn.current) return;
      setTrip({ from, to, vehicle: useVehicle, routes: found }); setSelectedId(null); setSaved({});
      if (scroll && window.innerWidth < 900) window.setTimeout(() => results.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    } catch (err) { if (mine === turn.current) { setError(err.message); setTrip(null); } }
    finally { if (mine === turn.current) setBusy(''); }
  }
  // Show a first result on opening, so the page is never empty.
  useEffect(() => { search(false); return () => { turn.current += 1; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function useHere() {
    setBusy('locate'); setError('');
    try { gps.current = await locateMe(); setFromText(gps.current.label); } catch (err) { setError(err.message); } finally { setBusy(''); }
  }
  async function save(route) {
    setBusy(`save-${route.id}`);
    try {
      await api.post('/trips', {
        origin_label: trip.from.label, destination_label: trip.to.label, origin_latitude: trip.from.latitude, origin_longitude: trip.from.longitude,
        destination_latitude: trip.to.latitude, destination_longitude: trip.to.longitude, preference: order, route_label: VEHICLES[trip.vehicle].label,
        mode: VEHICLES[trip.vehicle].mode, distance_meters: route.distance_meters, duration_seconds: Math.round(route.duration_seconds), estimated_co2_grams: route.co2, provider: route.provider || 'OpenStreetMap',
      });
      setSaved((old) => ({ ...old, [route.id]: true })); notify('Saved to My trips.');
    } catch (err) { notify(`This trip couldn’t be saved. ${err.message}`); } finally { setBusy(''); }
  }

  const routeOptions = routes.map((route, index) => ({ id: route.id, color: COLORS[index], selected: route.id === selected?.id, coordinates: route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })) }));
  const markers = trip ? [{ id: 'from', lat: trip.from.latitude, lng: trip.from.longitude, title: `Start: ${trip.from.label}` }, { id: 'to', lat: trip.to.latitude, lng: trip.to.longitude, title: `End: ${trip.to.label}`, kind: 'critical' }] : [];
  const name = (route, index) => (index === 0 ? { fastest: 'Fastest route', shortest: 'Shortest route', cleanest: 'Least CO₂ route' }[order] : `Option ${index + 1}`);

  return <div className="us-page">
    <PageIntro title="Where are you going?" description="Compare real road routes by time, distance and CO₂."/>
    <div className="us-planner">
      <form className="panel us-planner-form" onSubmit={(event) => { event.preventDefault(); search(); }}>
        <PlaceField label="From" value={fromText} onChange={setFromText} placeholder="Starting point"><button type="button" className="icon-btn" aria-label="Use my location" title="Use my location" onClick={useHere} disabled={Boolean(busy)}><LocateFixed size={17} className={busy === 'locate' ? 'us-spin' : ''}/></button></PlaceField>
        <PlaceField label="To" value={toText} onChange={setToText} placeholder="Where to?"><button type="button" className="icon-btn" aria-label="Swap start and destination" title="Swap" onClick={() => { setFromText(toText); setToText(fromText); }}><ArrowUpDown size={17}/></button></PlaceField>
        <div className="us-field"><label htmlFor="vehicle">Travelling by</label><select id="vehicle" value={vehicle} onChange={(event) => { setVehicle(event.target.value); if (trip) search(false, { vehicle: event.target.value }); }}>{Object.entries(VEHICLES).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}</select></div>
        <fieldset className="us-segment" disabled={Boolean(VEHICLES[vehicle].always)}><legend>Show first</legend><div>{preferencesFor(vehicle).map(([id, label]) => <button key={id} type="button" aria-pressed={order === id} className={order === id ? 'on' : ''} onClick={() => { setPreference(id); setSelectedId(null); }}>{label}</button>)}</div></fieldset>
        {vehicle === 'ambulance' && <p className="us-emergency"><Phone size={16}/><span>In an emergency call <a href="tel:108">108</a> or <a href="tel:112">112</a>. Ambulances always get the fastest route.</span></p>}
        <button className="primary us-big" type="submit" disabled={busy === 'plan'}><Navigation size={17}/>{busy === 'plan' ? 'Finding routes…' : 'Find routes'}</button>
      </form>
      <div className="panel us-map-panel us-planner-map"><CityMap markers={markers} routeOptions={routeOptions} zoom={12}/></div>
    </div>
    <div ref={results}/>
    <ErrorNotice message={error} onRetry={() => search()}/>
    {busy === 'plan' && !trip && <section className="panel us-pad"><InlineLoadingIndicator label="Finding routes…"/></section>}
    {trip && <section className={busy === 'plan' ? 'us-dim' : ''} aria-busy={busy === 'plan'}>
      <h3 className="us-section-title">{trip.from.label} → {trip.to.label}</h3>
      <div className="us-route-cards">{routes.map((route, index) => {
        const air = measuredAir(route), extra = Math.round((route.duration_seconds - fastest) / 60), isOn = route.id === selected.id;
        return <article key={route.id} className={`panel us-route ${isOn ? 'on' : ''}`} style={{ '--route': COLORS[index] }}>
          <button type="button" className="us-route-pick" aria-pressed={isOn} onClick={() => setSelectedId(route.id)}>
            <span className="us-route-name"><i/>{name(route, index)}</span>
            <strong>{formatDuration(route.duration_seconds)}</strong>
            <span className="us-route-facts"><span>{formatDistance(route.distance_meters)}</span>{route.co2 != null && <span><Leaf size={14}/>{route.co2 === 0 ? 'No tailpipe CO₂' : `${formatCo2(route.co2)} CO₂`}</span>}<span>{extra > 0 ? `+${formatDuration(extra * 60)}` : formatArrival(Date.now() + route.duration_seconds * 1000)}</span></span>
            {air && <span className="us-route-air"><Wind size={14}/>PM2.5 measured by our bus sensors on this road: {Math.round(air.average_pm25_ugm3)} µg/m³</span>}
          </button>
          <div className="us-route-actions"><button type="button" className="utility" onClick={() => save(route)} disabled={saved[route.id] || busy === `save-${route.id}`}>{saved[route.id] ? <BookmarkCheck size={15}/> : <Bookmark size={15}/>}{saved[route.id] ? 'Saved' : 'Save trip'}</button><a className="utility" href={googleMapsUrl({ ...trip, route })} target="_blank" rel="noreferrer"><ExternalLink size={15}/>Google Maps</a></div>
        </article>;
      })}</div>
      <p className="us-muted">{routes.length === 1 ? 'The map has only one sensible route for this trip. ' : ''}Times are for normal road speeds, without live traffic.{VEHICLES[trip.vehicle].topKmh ? ` They stay within the ${VEHICLES[trip.vehicle].topKmh} km/h limit for this vehicle.` : trip.vehicle === 'ambulance' ? ' With a siren an ambulance may be quicker.' : ''} {VEHICLES[trip.vehicle].gramsPerKm > 0 ? 'CO₂ is an estimate from distance and time.' : ''}</p>
      <NearbyPlaces place={trip.to}/>
    </section>}
  </div>;
}
