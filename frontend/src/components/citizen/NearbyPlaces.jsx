import { useEffect, useState } from 'react';
import { api } from '../../services/api/client.js';
import { formatDistance } from '../../utils/format.js';

const KINDS = [['health', 'Hospitals and medicine'], ['food', 'Food'], ['essentials', 'Fuel, ATM, toilets, police'], ['sights', 'Sights']];

export default function NearbyPlaces({ place }) {
  const [kind, setKind] = useState('health');
  const [state, setState] = useState({ busy: true, places: [], message: '' });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({ busy: true, places: [], message: '' });
    api.get(`/routing/nearby-places?latitude=${place.latitude}&longitude=${place.longitude}&radius_m=2500&kind=${kind}`, { timeoutMs: 20000, fallbackGraceMs: 0 })
      .then((data) => { if (alive) setState({ busy: false, places: (data.places || []).slice(0, 8), message: data.message || '' }); })
      .catch(() => { if (alive) setState({ busy: false, places: [], message: 'Nearby places aren’t loading right now.' }); });
    return () => { alive = false; };
  }, [place.latitude, place.longitude, kind, retry]);
  return <section className="panel us-nearby">
    <div className="panel-head"><h3>Near {place.label}</h3></div>
    <div className="us-chips" role="group" aria-label="Kind of place">{KINDS.map(([id, label]) => <button key={id} type="button" aria-pressed={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>{label}</button>)}</div>
    {state.busy ? <p className="us-pad us-muted" role="status">Looking around…</p>
      : state.places.length ? <ul className="us-place-list">{state.places.map((item) => <li key={item.id}><a href={`https://www.google.com/maps/search/?api=1&query=${item.latitude},${item.longitude}`} target="_blank" rel="noreferrer"><span><b>{item.name}</b><small>{item.category}{item.opening_hours === '24/7' ? ' · open 24 hours' : ''}</small></span><em>{formatDistance(item.distance_meters)}</em></a></li>)}</ul>
        : <p className="us-pad us-muted">{state.message || 'Nothing of this kind is mapped nearby.'} <button type="button" className="us-link" onClick={() => setRetry(retry + 1)}>Try again</button></p>}
  </section>;
}
