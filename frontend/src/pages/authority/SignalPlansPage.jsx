import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Box, Check, Pause, Play, X } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { ErrorNotice } from '../../components/shared/Toast.jsx';
import useApiResource from '../../hooks/useApiResource.js';
import { useApp } from '../../context/AppContext.jsx';
import { api, endpoints } from '../../services/api/client.js';
import { buildSignalSchedule } from '../../services/trafficSignalMotion.js';
import { byBenefit, customToPlan, loadComparisons, mergePlans, readCustom, saveCustom, verdict } from '../../services/signalPlans.js';
import { formatChange, formatDateTime } from '../../utils/format.js';
import './signal-plans-premium.css';

const SignalStage3D = lazy(() => import('./SignalStage3D.jsx'));
const DEMANDS = [['north_south_heavy', 'Heavy north–south'], ['east_west_heavy', 'Heavy east–west'], ['balanced_busy', 'Busy in both directions'], ['moderate', 'Moderate'], ['light', 'Light, at night']];
const AXES = [['north_south', 'North–south'], ['east_west', 'East–west']];

/** Green, yellow and red for each direction over one cycle. */
function CycleBars({ phases }) {
  const cycle = phases.reduce((sum, p) => sum + p.green_seconds + p.yellow_seconds + p.all_red_seconds, 0);
  return <div className="us-cycle" role="img" aria-label={phases.map((p) => `${p.movement.replace('_', ' ')}: ${p.green_seconds} seconds green`).join(', ')}>{AXES.map(([axis, label]) => <div key={axis}><span>{label}</span><div>{phases.flatMap((phase, index) => (phase.movement === axis
    ? [['green', phase.green_seconds], ['yellow', phase.yellow_seconds], ['red', phase.all_red_seconds]] : [['red', phase.green_seconds + phase.yellow_seconds + phase.all_red_seconds]]).filter(([, s]) => s > 0).map(([stage, s]) => <i key={`${index}${stage}`} className={`is-${stage}`} style={{ flexGrow: s }}>{stage === 'green' ? `${s} s` : ''}</i>))}</div></div>)}<small>One full cycle takes {cycle} seconds</small></div>;
}

function CustomForm({ onDone }) {
  const [form, setForm] = useState({ ns: 36, ew: 24, yellow: 3, red: 1, demand: 'north_south_heavy' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (event) => setForm({ ...form, [key]: key === 'demand' ? event.target.value : Number(event.target.value) });
  async function run(event) {
    event.preventDefault(); setBusy(true); setError('');
    const phases = [['North South', 'north_south', form.ns], ['East West', 'east_west', form.ew]].map(([name, movement, seconds]) => ({ name, movement, green_seconds: seconds, yellow_seconds: form.yellow, all_red_seconds: form.red }));
    try { const plan = customToPlan(await api.post('/traffic/simulation/plan-scenario', { signal_plan: { phases }, demand: form.demand }, { timeoutMs: 180000 }), phases); saveCustom(plan); onDone(plan); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <form className="us-custom" onSubmit={run}>
    {[['ns', 'North–south green', 7, 120], ['ew', 'East–west green', 7, 120], ['yellow', 'Yellow', 3, 6], ['red', 'All red', 0, 6]].map(([key, label, min, max]) => <div className="us-field" key={key}><label htmlFor={`plan-${key}`}>{label} (s)</label><input id={`plan-${key}`} type="number" min={min} max={max} required value={form[key]} onChange={set(key)}/></div>)}
    <div className="us-field is-wide"><label htmlFor="plan-demand">Traffic</label><select id="plan-demand" value={form.demand} onChange={set('demand')}>{DEMANDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></div>
    {error && <p className="us-login-error" role="alert">{error}</p>}
    <button className="primary us-big" type="submit" disabled={busy}>{busy ? 'Simulating six hours of traffic…' : 'Test this plan'}</button>
  </form>;
}

export default function SignalPlansPage() {
  const { signedIn, notify } = useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [plans, setPlans] = useState(null);
  const [error, setError] = useState('');
  const [show3d, setShow3d] = useState(false);
  const [playing, setPlaying] = useState(true);
  const details = useRef(null);
  const choose = (id) => { setParams({ plan: id }, { replace: true }); if (window.innerWidth < 900) details.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const saved = useApiResource(() => api.get(endpoints.signalPlans, { timeoutMs: 15000, fallbackGraceMs: 0 }), []);
  useEffect(() => { loadComparisons().then((data) => { const custom = readCustom(); setPlans([...(custom ? [custom] : []), ...mergePlans(data).sort(byBenefit)]); }).catch(() => setError('The plans didn’t load. Check your connection and reload the page.')); }, []);
  const plan = plans?.find((item) => item.id === params.get('plan')) || plans?.find((item) => item.id !== 'custom');
  const schedule = useMemo(() => (plan ? buildSignalSchedule(plan) : null), [plan]);
  const drafts = (Array.isArray(saved.data) ? saved.data : []).slice(0, 8);
  async function review(draft, action) {
    try { await api.post(`/signals/plans/${draft.id}/${action}`, { note: 'Reviewed on the Signal Plans page.' }); notify(action === 'approve' ? 'Plan approved. No real signal was changed.' : 'Plan rejected.'); await saved.reload(); } catch (err) { notify(err.message); }
  }
  if (error) return <ErrorNotice message={error}/>;
  if (!plan) return <section className="panel us-pad"><InlineLoadingIndicator label="Loading signal plans…"/></section>;
  const result = verdict(plan);
  const custom = (next) => { setPlans((old) => [next, ...old.filter((item) => item.id !== 'custom')]); setParams({ plan: 'custom' }, { replace: true }); notify('Done. Your plan was tested on the same traffic as fixed timing.'); };

  return <div className="us-page">
    <PageIntro title="Signal Plans" description="Twelve timing plans, each measured in simulation against fixed signals. Nothing here controls real traffic lights."/>
    <div className="us-plan-layout">
      <section className="panel"><div className="panel-head"><h3>Plans, best first</h3><span className="us-muted">Change in waiting</span></div>
        <ul className="us-plan-list">{plans.map((item) => <li key={item.id}><button type="button" aria-pressed={item.id === plan.id} className={item.id === plan.id ? 'on' : ''} onClick={() => choose(item.id)}><span><b>{item.name}</b><small>{item.demand_label}</small></span><em className={`is-${verdict(item).tone}`}>{formatChange(item.change_percent.avg_wait_s)}</em></button></li>)}</ul>
      </section>
      <div ref={details} className="us-anchor">
        <section className="panel"><div className="panel-head"><h3>{plan.name}</h3><button className="primary" type="button" onClick={() => navigate(`/authority/traffic-simulation?plan=${plan.id}`)}><Play size={16}/>Watch the simulation</button></div>
          <div className="us-pad"><p className={`us-verdict is-${result.tone}`}><b>{result.short}</b>{result.text}</p><p>{plan.rationale}</p><CycleBars phases={plan.phases}/>
            <table className="us-table"><thead><tr><th>Average of {plan.runs} runs</th><th>Fixed</th><th>Plan</th><th>Change</th></tr></thead><tbody>{[['Wait per vehicle', 'avg_wait_s', ' s'], ['Vehicles queued', 'avg_queue', ''], ['Trips finished in the hour', 'completed_in_hour', ''], ['CO₂', 'co2_kg', ' kg'], ['Soot and dust (PM)', 'pm_g', ' g']].map(([label, key, unit]) => <tr key={key}><td>{label}</td><td>{Math.round(plan.baseline[key]).toLocaleString('en-IN')}{unit}</td><td>{Math.round(plan.plan[key]).toLocaleString('en-IN')}{unit}</td><td>{formatChange(plan.change_percent[key])}</td></tr>)}</tbody></table>
            {!show3d && <button className="utility" type="button" onClick={() => setShow3d(true)}><Box size={16}/>See the lights in 3D</button>}
          </div>
          {show3d && <div className="us-stage3d"><button type="button" className="utility" onClick={() => setPlaying(!playing)}>{playing ? <Pause size={15}/> : <Play size={15}/>}{playing ? 'Pause' : 'Play'}</button><Suspense fallback={<div className="us-pad"><InlineLoadingIndicator label="Building the 3D junction…"/></div>}><SignalStage3D key={plan.id} schedule={schedule} scenario="baseline" playing={playing} onSignal={() => {}}/></Suspense></div>}
        </section>
        <section className="panel"><div className="panel-head"><div><h3>Try your own timings</h3><p className="us-muted">Runs your plan and fixed timing three times each. Takes about 10 to 30 seconds.</p></div></div><CustomForm onDone={custom}/></section>
        {drafts.length > 0 && <section className="panel"><div className="panel-head"><div><h3>Drafts from the Traffic Agent</h3><p className="us-muted">Approving records the decision. It does not change a real signal.</p></div></div><ul className="us-reports">{drafts.map((draft) => <li key={draft.id}><div><span className="us-tag">{draft.status}</span><b>{draft.cycle_seconds} s cycle</b><p>{draft.rationale}</p><small>{formatDateTime(draft.created_at)}</small></div>{['draft', 'recommended', 'pending', 'pending_review', 'simulated'].includes(draft.status) && <div className="us-row-actions"><button className="primary" type="button" disabled={!signedIn} onClick={() => review(draft, 'approve')}><Check size={15}/>Approve</button><button className="utility" type="button" disabled={!signedIn} onClick={() => review(draft, 'reject')}><X size={15}/>Reject</button></div>}</li>)}</ul></section>}
      </div>
    </div>
    <p className="us-muted">Plans only help when they match the traffic, which is why some of them score worse here. <Link to="/authority/traffic-simulation">See how we measure</Link>.</p>
  </div>;
}
