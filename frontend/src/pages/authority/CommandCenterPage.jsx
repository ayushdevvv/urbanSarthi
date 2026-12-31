import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bell, PlayCircle, RadioTower, Wind } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import { EmptyState } from '../../components/shared/Toast.jsx';
import useApiResource from '../../hooks/useApiResource.js';
import { CITIES, useApp } from '../../context/AppContext.jsx';
import { api, endpoints } from '../../services/api/client.js';
import { loadAirReport } from '../../services/airQuality.js';
import { byBenefit, loadComparisons, mergePlans } from '../../services/signalPlans.js';
import { formatAgo, formatChange } from '../../utils/format.js';

const QUICK = { timeoutMs: 15000, fallbackGraceMs: 0 };
const inCity = (item, city) => item.latitude != null && Math.abs(item.latitude - city.latitude) < 0.5 && Math.abs(item.longitude - city.longitude) < 0.5;

export default function CommandCenterPage() {
  const { city, setCity } = useApp();
  const [air, setAir] = useState(null);
  const [plans, setPlans] = useState([]);
  const reports = useApiResource(() => api.get('/agent/authority/incidents?limit=100', QUICK), []);
  const field = useApiResource(() => api.get('/iot/latest', QUICK), []);
  const junctions = useApiResource(() => api.get(endpoints.junctions, QUICK), []);
  useEffect(() => { let alive = true; setAir(null); loadAirReport(city.latitude, city.longitude).then((data) => { if (alive) setAir(data); }).catch(() => { if (alive) setAir({ failed: true }); }); return () => { alive = false; }; }, [city]);
  useEffect(() => { loadComparisons().then((data) => setPlans(mergePlans(data).sort(byBenefit).slice(0, 3))).catch(() => {}); }, []);
  const open = (Array.isArray(reports.data) ? reports.data : []).filter((item) => ['submitted', 'reviewing', 'verified'].includes(item.status));
  const devices = (field.data?.devices || []).filter((item) => !/^test/i.test(item.device_id)), online = devices.filter((item) => item.online);
  const known = (Array.isArray(junctions.data) ? junctions.data : []).filter((item) => inCity(item, city));
  const markers = [...known.map((item) => ({ id: `j${item.id}`, lat: item.latitude, lng: item.longitude, title: item.name, description: 'Junction on our list', kind: 'none' })), ...open.filter((item) => inCity(item, city)).map((item) => ({ id: item.reference_id, lat: item.latitude, lng: item.longitude, title: item.title, description: formatAgo(item.reported_at), kind: ['critical', 'high'].includes(item.severity) ? 'critical' : 'busy' }))];
  const cards = [
    { to: '/authority/alerts', icon: Bell, label: 'Citizen reports open', value: reports.data ? open.length : reports.error ? '—' : '…', note: reports.error ? 'Server not answering' : !reports.data ? 'Checking' : open.length ? `Newest ${formatAgo(open[0].reported_at)}` : 'Nothing is waiting' },
    { to: '/authority/aqi-forecast', icon: Wind, label: `Air in ${city.name}`, value: air?.aqi ?? (air?.failed ? '—' : '…'), note: air?.band ? `${air.band.name}, mainly ${air.main}` : air?.failed ? 'Service not answering' : 'Checking', color: air?.band?.color },
    { to: '/authority/iot', icon: RadioTower, label: 'Our sensors', value: field.data ? (online.length ? 'Live' : devices.length ? 'Off' : 'None') : field.error ? '—' : '…', note: online.length ? `${online.length} sending now` : devices.length ? `Last reading ${formatAgo(devices[0].received_at)}` : field.error ? 'Server not answering' : 'No readings yet' },
    { to: plans[0] ? `/authority/traffic-simulation?plan=${plans[0].id}` : '/authority/traffic-simulation', icon: PlayCircle, label: 'Best tested signal plan', value: plans[0] ? formatChange(plans[0].change_percent.avg_wait_s) : '…', note: plans[0] ? `waiting with ${plans[0].name}, in simulation` : 'Loading' },
  ];
  return <div className="us-page">
    <PageIntro title="Overview" description="What needs attention in the city today." action={<label className="us-city is-box"><span>City</span><select value={city.id} onChange={(event) => setCity(event.target.value)}>{Object.values(CITIES).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}/>
    <div className="us-overview">{cards.map(({ to, icon: Icon, label, value, note, color }) => <Link key={label} to={to} className="panel" style={color ? { borderLeft: `5px solid ${color}` } : undefined}><small><Icon size={16}/>{label}</small><b>{value}</b><span>{note}</span></Link>)}</div>
    <div className="us-traffic-layout is-map-first">
      <section className="panel us-map-panel"><div className="panel-head"><h3>{city.name}</h3></div><CityMap zoom={11} markers={markers}/><div className="us-map-legend"><span><i className="us-dot us-dot-critical"/>Serious report</span><span><i className="us-dot us-dot-busy"/>Report</span>{known.length > 0 && <span><i className="us-dot us-dot-none"/>Junction we follow</span>}</div></section>
      <section className="panel"><div className="panel-head"><h3>Newest citizen reports</h3><Link className="us-link" to="/authority/alerts">All</Link></div>{open.length ? <ul className="us-reports">{open.slice(0, 5).map((item) => <li key={item.reference_id}><div><span className={`us-tag us-tag-${item.severity}`}>{item.severity}</span><b>{item.title}</b><small>{formatAgo(item.reported_at)}</small></div></li>)}</ul> : reports.error && !reports.data ? <EmptyState title="Reports aren’t loading" description="There may be reports waiting. Try again in a minute."/> : !reports.data ? <EmptyState title="Loading reports…"/> : <EmptyState title="Nothing is waiting" description="Reports from the citizen app appear here."/>}</section>
    </div>
    <section className="panel"><div className="panel-head"><h3>Signal plans that helped most in simulation</h3><Link className="us-link" to="/authority/signal-plans">All 12 plans</Link></div><ul className="us-roads">{plans.map((plan) => <li key={plan.id}><span className="us-road-name"><b>{plan.name}</b><small>{plan.demand_label}</small></span><span className="us-road-speed"><b className="is-good">{formatChange(plan.change_percent.avg_wait_s)} waiting</b><small><Link to={`/authority/traffic-simulation?plan=${plan.id}`}>Watch <ArrowRight size={12}/></Link></small></span></li>)}</ul></section>
  </div>;
}
