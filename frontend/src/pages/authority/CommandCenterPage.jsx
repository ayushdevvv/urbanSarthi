import seed from '../../data/trafficSimulationSeed.json';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, AirVent, AlertTriangle, Cloud, MapPin, Navigation, RefreshCw } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { EmptyState } from '../../components/shared/Toast.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import useApiResource from '../../hooks/useApiResource.js';
import { api, endpoints } from '../../services/api/client.js';

const display = (value, suffix = '') => value === null || value === undefined ? '—' : `${value}${suffix}`;

async function loadCommandOverview() {
  const result = await api.get(endpoints.commandOverview);
  if (!result || typeof result !== 'object' || !['traffic', 'network', 'air_quality', 'alerts'].some((key) => key in result)) {
    throw new Error('Overview data is not ready.');
  }
  return result;
}
function Kpi({ icon: Icon, label, value, caption }) {
  return <div className="kpi"><div className="kpi-head"><Icon size={16}/><span>{label}</span></div><div className="compare single-value"><div><b>{value}</b><small>{caption || 'Latest API observation'}</small></div></div></div>;
}

export default function CommandCenterPage() {
  const navigate = useNavigate();
  const { data, loading, reload, error } = useApiResource(loadCommandOverview, []);
  const { data: junctions } = useApiResource(() => api.get(endpoints.junctions), []);
  const [selected, setSelected] = useState(null);
  const [detailOpen, setDetailOpen] = useState(true);

  const overview = data || {traffic:{},network:{},air_quality:{},alerts:{}};
  const {data: field} = useApiResource(() => api.get('/iot/overview?hours=0'), []);
  const simulated = overview.traffic?.mean_congestion_score == null;
  const { data: modeled } = useApiResource(() => api.get('/aqi/location-forecast?latitude=28.6139&longitude=77.2090'), []);
  const historical = overview?.air_quality?.historical_reference;
  const modeledAqi = modeled?.current?.us_aqi;
  const hotSpots = overview?.traffic?.junctions_high_congestion || [];
  const markers = useMemo(() => (junctions || []).filter((j) => Number.isFinite(Number(j.latitude)) && Number.isFinite(Number(j.longitude))).map((j) => ({
    id: j.id, lat: j.latitude, lng: j.longitude, title: j.name,
    description: `Status: ${j.status || 'unknown'}`,
    kind: j.status === 'online' ? 'normal' : 'busy',
  })), [junctions]);
  const mapMarkers = [...markers, ...(historical?.stations || []).filter(r => r.latitude != null && r.longitude != null).map(r => ({id: `aqi-${r.id}`, lat: r.latitude, lng: r.longitude, title: r.name, description: `Stored AQI ${r.aqi} · ${new Date(r.observed_at).toLocaleString()} · ${r.source}`, kind: 'busy'}))];
  const picked = selected || hotSpots[0] || null;

  return <>
    <PageIntro eyebrow="INTEGRATED COMMAND & CONTROL CENTRE" title="Authority operations" description="Your integrated command centre for traffic, air quality, junctions and citywide mobility." action={<button className="live-pill" onClick={reload}><i/>{loading ? 'Refreshing…' : 'Refresh overview'} <RefreshCw size={13}/></button>} />
    {!data && loading ? <section className="panel overview-loading-state" aria-live="polite">
      {error ? <EmptyState title="Overview unavailable" description={error}/> : <InlineLoadingIndicator label="Preparing your city overview" />}
      <div className="overview-loading-bars"><i/><i/><i/><i/></div>
    </section> : <>
      <div className="kpi-grid">
        <Kpi icon={Activity} label={simulated ? "Simulated queue" : "Congestion index"} value={overview?.traffic?.mean_congestion_score ?? seed.queue_now} caption={simulated ? "Trained SUMO scenario · not live traffic" : "Latest stored traffic observations"} />
        <Kpi icon={Navigation} label="Online junctions" value={display(overview?.network?.junctions_online, ` / ${overview?.network?.junctions_total ?? '—'}`)} caption="Reported junction status" />
        <Kpi icon={AirVent} label={overview?.air_quality?.mean_aqi != null ? "Average station AQI" : modeledAqi != null ? "Delhi modeled US AQI" : "Last stored station AQI"} value={overview?.air_quality?.mean_aqi ?? modeledAqi ?? historical?.mean_aqi ?? "Unavailable"} caption={overview?.air_quality?.mean_aqi != null ? "Recent station observations" : modeledAqi != null ? `${modeled.provider} · model estimate, not station data` : historical?.last_observed_at ? `Historical · ${new Date(historical.last_observed_at).toLocaleDateString()}` : "No station data"} />
        <Kpi icon={Cloud} label="Active alerts" value={display(overview?.alerts?.active_count)} caption="Alerts currently active" />
      </div>
      <div className="kpi-grid">
        <Kpi icon={Activity} label="Simulated vehicles" value={seed.vehicles_now} caption="Supplied SUMO scenario" />
        <Kpi icon={Navigation} label="Forecast queue (30 min)" value={seed.predicted_queue_30min} caption="Trained XGBoost model" />
        <Kpi icon={AirVent} label="IoT readings" value={field?.samples ?? '—'} caption="All-time hardware samples" />
        <Kpi icon={MapPin} label="IoT devices" value={field?.devices ?? '—'} caption="All-time reporting devices" />
      </div>
      {error && <p role="alert">City feed unavailable. Showing the supplied simulation separately.</p>}
      <div className="control-grid">
        <section className="panel map-panel"><div className="panel-head"><div><div className="eyebrow">CITY MAP</div><h3>Registered junctions + stored AQI stations</h3></div><div className="legend"><span><i className="green-dot"/>Online</span><span><i className="yellow-dot"/>Reference / stored</span><span><i className="red-dot"/>Critical</span></div></div>
          <CityMap markers={mapMarkers} zoom={11} className="authority-map" />
          <div className="map-foot"><span><Navigation size={13}/> Traffic junctions</span><span><AirVent size={13}/> AQI observations</span><small>{markers.length ? `${markers.length} registered junctions mapped` : 'Priority corridors and monitored junctions'}</small></div>
        </section>
        <aside className="panel hotspot"><div className="hotspot-head"><span className={picked ? 'critical' : 'status-pill'}>{picked ? 'HIGH CONGESTION' : 'NO HOTSPOT DATA'}</span><button className="icon-btn" aria-label="Toggle selected hotspot" onClick={() => setDetailOpen(!detailOpen)}>{detailOpen ? '×' : <MapPin size={16}/>}</button></div>
          {detailOpen && picked ? <><h3>{picked.name || `Junction ${picked.junction_id}`}</h3><p>Latest stored congestion observation</p><div className="hot-metrics"><div><small>Vehicles</small><b>{display(picked.vehicle_count)}</b></div><div><small>Queue length</small><b>{display(picked.queue_length_m, ' m')}</b></div><div><small>Congestion</small><b>{display(picked.congestion_score)}</b></div></div><div className="hotspot-detail-row"><span>Observed at</span><b>{picked.observed_at ? new Date(picked.observed_at).toLocaleString() : 'Latest period'}</b></div><button className="control-link" onClick={() => navigate('/authority/traffic-agent')}>Signal strategy <b>Open Traffic Agent <Navigation size={14}/></b></button></> : <><h3>Simulation hotspots</h3><p>Supplied trained model · not live road observations</p>{seed.roads.slice(0,5).map(r=><div className="compact-stat-row" key={r.road}><span>{r.road}</span><b>{r.queue_now} → {r.predicted_queue_30min}</b></div>)}</>}
        </aside>
      </div>
      <div className="below-grid"><section className="panel compact-list"><div className="panel-head"><div><div className="eyebrow">NETWORK STATUS</div><h3>Junction clusters</h3></div><span>{display(overview?.network?.clusters_online, ` / ${display(overview?.network?.clusters_total ?? '—')} online`)}</span></div><div className="compact-stat-row"><span>Junctions with recent traffic data</span><b>{display(overview?.network?.junctions_with_recent_traffic_data)}</b></div><div className="compact-stat-row"><span>Junctions with forecasts</span><b>{display(overview?.traffic?.forecasted_junction_count)}</b></div><div className="compact-stat-row"><span>Stations with recent AQI data (1h)</span><b>{display(overview?.air_quality?.stations_with_recent_data)}</b></div></section>
        <section className="panel compact-list"><div className="panel-head"><div><div className="eyebrow">ACTIVE ALERTS</div><h3>Operational notices</h3></div><span>{display(overview?.alerts?.active_count)} active</span></div>{(overview?.alerts?.items || []).length ? overview.alerts.items.slice(0, 4).map((alert) => <div className="alert-row" key={alert.id}><span className={`severity-dot severity-${String(alert.severity || '').toLowerCase()}`}/><div><b>{alert.title}</b><small>{alert.category} · {alert.created_at ? new Date(alert.created_at).toLocaleString() : 'Current notice'}</small></div></div>) : <EmptyState title="No active alerts" description="No active notices in this view."/>}</section></div>
    </>}
  </>;
}
