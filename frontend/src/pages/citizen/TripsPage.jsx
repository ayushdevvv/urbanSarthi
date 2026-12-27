import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Download, Navigation, Trash2 } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { EmptyState, ErrorNotice } from '../../components/shared/Toast.jsx';
import useApiResource from '../../hooks/useApiResource.js';
import { api, endpoints } from '../../services/api/client.js';
import { useApp } from '../../context/AppContext.jsx';
import { formatCo2, formatDate, formatDistance, formatDuration } from '../../utils/format.js';

const VEHICLE = { walking: 'walk', cycling: 'cycle' };

export default function TripsPage() {
  const { notify } = useApp();
  const [busy, setBusy] = useState(null);
  const { data, loading, error, reload } = useApiResource(() => api.get(endpoints.trips), []);
  const trips = (Array.isArray(data) ? data : []).filter((trip) => trip.status !== 'cancelled');
  const done = trips.filter((trip) => trip.status === 'completed');
  const saved = done.reduce((sum, trip) => sum + (Number(trip.actual_metrics?.co2_saved_vs_car_grams) || 0), 0);

  async function act(trip, task, message) {
    setBusy(trip.id);
    try { await task(); notify(message); await reload(); } catch (err) { notify(`That didn’t work. ${err.message}`); } finally { setBusy(null); }
  }
  function download() {
    // A leading = + - or @ could run as a formula when the file is opened in a spreadsheet.
    const cell = (value) => { const text = String(value ?? ''); return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`; };
    const rows = [['Date', 'From', 'To', 'By', 'Distance (km)', 'Time (min)', 'CO2 (g)', 'Done'], ...trips.map((trip) => [formatDate(trip.created_at), trip.origin_label, trip.destination_label, trip.actual_metrics?.route_label, ((trip.distance_meters || 0) / 1000).toFixed(1), Math.round((trip.duration_seconds || 0) / 60), Math.round(trip.actual_metrics?.estimated_co2_grams ?? 0), trip.status === 'completed' ? 'Yes' : 'No'])];
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([`\ufeff${rows.map((row) => row.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
    link.download = 'my-trips.csv'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return <div className="us-page">
    <PageIntro title="My trips" description="Trips you saved on this device. Nobody else can see them." action={trips.length > 0 && <button className="utility" type="button" onClick={download}><Download size={15}/>Download list</button>}/>
    <ErrorNotice message={error} onRetry={reload}/>
    {loading && !data ? <section className="panel us-pad"><InlineLoadingIndicator label="Loading your trips…"/></section> : !trips.length ? !error && <section className="panel"><EmptyState title="No saved trips yet" description="Find a route and press “Save trip” to keep it here." action={<Link className="primary" to="/citizen"><Navigation size={15}/>Find a route</Link>}/></section> : <>
      <div className="us-stats"><div className="panel"><small>Trips done</small><b>{done.length}</b><span>of {trips.length} saved</span></div><div className="panel"><small>Distance covered</small><b>{formatDistance(done.reduce((sum, trip) => sum + (trip.distance_meters || 0), 0))}</b></div><div className="panel"><small>CO₂ avoided</small><b>{formatCo2(saved)}</b><span>by walking or cycling instead of driving</span></div></div>
      <ul className="us-trips">{trips.map((trip) => {
        const co2 = trip.actual_metrics?.estimated_co2_grams;
        return <li key={trip.id} className="panel"><div><small>{formatDate(trip.created_at)} · {trip.actual_metrics?.route_label || 'Car'}{trip.status === 'completed' && <em><Check size={13}/>Done</em>}</small><b>{trip.origin_label} → {trip.destination_label}</b><span>{formatDuration(trip.duration_seconds)} · {formatDistance(trip.distance_meters)}{co2 != null && ` · ${co2 === 0 ? 'no tailpipe CO₂' : `${formatCo2(co2)} CO₂`}`}</span></div>
          <div className="us-row-actions"><Link className="utility" to="/citizen" state={{ from: trip.origin_label, to: trip.destination_label, vehicle: VEHICLE[trip.actual_metrics?.mode] }}><Navigation size={15}/>Plan again</Link>{trip.status !== 'completed' && <button className="utility" type="button" disabled={busy === trip.id} onClick={() => act(trip, () => api.post(`/trips/${trip.id}/complete`), 'Marked as done.')}><Check size={15}/>I did this trip</button>}<button className="icon-btn" type="button" aria-label={`Delete trip to ${trip.destination_label}`} disabled={busy === trip.id} onClick={() => act(trip, () => api.delete(`/trips/${trip.id}`), 'Trip deleted.')}><Trash2 size={16}/></button></div></li>;
      })}</ul></>}
  </div>;
}
