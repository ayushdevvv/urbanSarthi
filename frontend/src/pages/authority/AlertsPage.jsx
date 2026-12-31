import { useState } from 'react';
import { MapPin } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import CityMap from '../../components/maps/CityMap.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { EmptyState, ErrorNotice } from '../../components/shared/Toast.jsx';
import useApiResource from '../../hooks/useApiResource.js';
import { useApp } from '../../context/AppContext.jsx';
import { api } from '../../services/api/client.js';
import { currentNotices, formatAgo } from '../../utils/format.js';

const NEXT = { submitted: [['verified', 'Confirm'], ['dismissed', 'Dismiss']], reviewing: [['verified', 'Confirm'], ['dismissed', 'Dismiss']], verified: [['resolved', 'Mark as fixed']] };
const LABEL = { submitted: 'New', reviewing: 'In review', verified: 'Confirmed', resolved: 'Fixed', dismissed: 'Dismissed', active: 'Active' };
const RANK = { critical: 0, high: 1, medium: 2, low: 3 };

export default function AlertsPage() {
  const { signedIn, notify } = useApp();
  const [show, setShow] = useState('open');
  const [busy, setBusy] = useState('');
  const reports = useApiResource(() => api.get('/agent/authority/incidents?limit=100', { timeoutMs: 15000, fallbackGraceMs: 0 }), []);
  const alerts = useApiResource(() => api.get('/alerts?limit=100', { timeoutMs: 15000, fallbackGraceMs: 0 }), []);
  const all = Array.isArray(reports.data) ? reports.data : [];
  const isOpen = (item) => Boolean(NEXT[item.status]);
  const list = all.filter((item) => (show === 'open' ? isOpen(item) : !isOpen(item))).sort((a, b) => (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9) || new Date(b.reported_at) - new Date(a.reported_at));
  const notices = currentNotices(alerts.data);

  async function move(item, status) {
    setBusy(item.reference_id);
    try { await api.patch(`/agent/authority/incidents/${item.reference_id}`, { status }); notify(`${item.reference_id}: ${LABEL[status].toLowerCase()}.`); await reports.reload(); }
    catch (err) { notify(err.message); } finally { setBusy(''); }
  }
  return <div className="us-page">
    <PageIntro title="Alerts and citizen reports" description="Road problems sent by citizens, and notices from the city team."/>
    <ErrorNotice message={reports.error ? 'Our server isn’t answering, so new reports may be missing here.' : ''} onRetry={reports.reload}/>
    {notices.length > 0 && <section className="panel"><div className="panel-head"><h3>Active notices</h3></div><ul className="us-reports">{notices.map((item) => <li key={item.id}><div><b>{item.title}</b><p>{item.description}</p><small>{formatAgo(item.starts_at || item.created_at)}</small></div></li>)}</ul></section>}
    <div className="us-traffic-layout">
      <section className="panel"><div className="panel-head"><h3>Citizen reports</h3><div className="us-chips is-tight" role="group" aria-label="Which reports">{[['open', reports.data ? `Open (${all.filter(isOpen).length})` : 'Open'], ['closed', 'Closed']].map(([id, label]) => <button key={id} type="button" aria-pressed={show === id} className={show === id ? 'on' : ''} onClick={() => setShow(id)}>{label}</button>)}</div></div>
        {reports.loading && !reports.data ? <div className="us-pad"><InlineLoadingIndicator label="Loading reports…"/></div> : list.length ? <ul className="us-reports">{list.map((item) => <li key={item.reference_id}>
          <div><span className={`us-tag us-tag-${item.severity}`}>{item.severity}</span><span className="us-tag">{LABEL[item.status] || item.status}</span><b>{item.title}</b><p>{item.description}</p><small>{item.reference_id} · {formatAgo(item.reported_at)}{item.latitude != null && <> · <a href={`https://www.google.com/maps/search/?api=1&query=${item.latitude},${item.longitude}`} target="_blank" rel="noreferrer"><MapPin size={12}/> Map</a></>}</small></div>
          {NEXT[item.status] && <div className="us-row-actions">{NEXT[item.status].map(([status, label]) => <button key={status} type="button" className={status === 'dismissed' ? 'utility' : 'primary'} disabled={!signedIn || busy === item.reference_id} title={signedIn ? undefined : 'Sign in to change reports'} onClick={() => move(item, status)}>{label}</button>)}</div>}
        </li>)}</ul> : !reports.data ? <EmptyState title="Reports aren’t loading" description="There may be reports waiting. Try again in a minute."/> : <EmptyState title={show === 'open' ? 'Nothing is waiting' : 'No closed reports'} description={show === 'open' ? 'New reports from the citizen app appear here.' : ''}/>}
        {!signedIn && list.some(isOpen) && <p className="us-pad us-muted">Demo view: sign in to confirm or close reports.</p>}
      </section>
      <section className="panel us-map-panel"><CityMap zoom={12} markers={list.filter((item) => item.latitude != null).map((item) => ({ id: item.reference_id, lat: item.latitude, lng: item.longitude, title: item.title, kind: RANK[item.severity] <= 1 ? 'critical' : 'busy' }))}/></section>
    </div>
  </div>;
}
