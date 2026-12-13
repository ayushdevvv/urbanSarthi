import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, LoaderCircle, Pause, Play, Plus, RefreshCw, SlidersHorizontal, Zap } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import { EmptyState } from '../../components/shared/Toast.jsx';
import useApiResource from '../../hooks/useApiResource.js';
import { api, endpoints } from '../../services/api/client.js';
import { useApp } from '../../context/AppContext.jsx';
import { buildSignalSchedule } from '../../services/trafficSignalMotion.js';
import SignalStage3D from './SignalStage3D.jsx';
import './signal-plans-premium.css';

function seconds(n) {
  return Number.isFinite(n) ? `${n}s` : 'Not set';
}

function planLabel(plan) {
  return String(plan?.plan_type || 'Timing scenario').split('_').join(' ');
}

function scenarioFor(plan) {
  const type = String(plan?.plan_type || '').toLowerCase();
  if (type.includes('transit') || type.includes('priority') || type.includes('adaptive')) return 'signal_priority';
  if (type.includes('peak') || type.includes('surge')) return 'demand_surge';
  return 'baseline';
}

const SCENARIO_CHIP = { signal_priority: 'SIGNAL PRIORITY', demand_surge: 'HIGH DEMAND', baseline: 'BALANCED FLOW' };

const STAGE_TEXT = { green: 'GO', yellow: 'READY', red: 'STOP' };

// One vertical signal head with the three lamps and the LED countdown, drawn in the page.
function SignalHead(props) {
  const stage = props.stage;
  return <div className={`sp-head sp-head-${stage}`}>
    <div className="sp-head-top"><b>{props.label}</b><span>{STAGE_TEXT[stage]}</span></div>
    <div className="sp-head-body">
      <div className="sp-lamps">
        <i className={`sp-lamp sp-lamp-red ${stage === 'red' ? 'is-on' : ''}`} />
        <i className={`sp-lamp sp-lamp-amber ${stage === 'yellow' ? 'is-on' : ''}`} />
        <i className={`sp-lamp sp-lamp-green ${stage === 'green' ? 'is-on' : ''}`} />
      </div>
      <div className="sp-led"><b>{String(Math.max(0, props.count)).padStart(2, '0')}</b><small>SEC</small></div>
    </div>
  </div>;
}

// A bar for one axis. Green, yellow and red parts sit in cycle order and a playhead moves across them.
function TimelineRow(props) {
  const schedule = props.schedule;
  const axis = props.axis;
  const parts = [];
  schedule.phases.forEach(function each(phase) {
    if (phase.axis === axis) {
      parts.push({ stage: 'green', length: phase.green });
      if (phase.yellow > 0) parts.push({ stage: 'yellow', length: phase.yellow });
      if (phase.allRed > 0) parts.push({ stage: 'red', length: phase.allRed });
    } else {
      parts.push({ stage: 'red', length: phase.end - phase.start });
    }
  });
  return <div className="sp-row">
    <span className="sp-row-label">{props.label}</span>
    <div className="sp-bar">
      {parts.map(function renderPart(part, i) {
        return <span key={`${part.stage}-${i}`} className={`sp-seg sp-seg-${part.stage}`} style={{ width: `${(part.length / schedule.cycle) * 100}%` }}>{part.stage === 'green' && part.length >= 6 ? `${part.length}s` : ''}</span>;
      })}
      <em className="sp-playhead" style={{ left: `${props.position}%` }} />
    </div>
  </div>;
}

export default function SignalPlansPage() {
  const { notify } = useApp();
  const navigate = useNavigate();
  const plansResource = useApiResource(function loadPlans() { return api.get(endpoints.signalPlans); }, []);
  const junctionsResource = useApiResource(function loadJunctions() { return api.get(endpoints.junctions); }, []);
  const plans = plansResource.data;
  const reload = plansResource.reload;
  const junctions = junctionsResource.data;
  const [selectedId, setSelectedId] = useState(null);
  const [appliedPlan, setAppliedPlan] = useState(null);
  const [applying, setApplying] = useState(false);
  const [revision, setRevision] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [junctionId, setJunctionId] = useState('');
  const [name, setName] = useState('Operator submitted timing scenario');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState('');
  const [playing, setPlaying] = useState(true);
  const [live, setLive] = useState({ axis: 'NS', stage: 'green', secondsRemaining: 0, time: 0, cycle: 1, nsWait: 0, ewWait: 0 });

  const referencePlans = [
    { id: 'scenario-plan-1', junction_id: 12, plan_type: 'adaptive_peak', status: 'reference', cycle_seconds: 64, rationale: 'Scenario timing balances the heavier north south flow.', phases: [{ name: 'North South', movement: 'north_south', green_seconds: 34, yellow_seconds: 3, all_red_seconds: 1 }, { name: 'East West', movement: 'east_west', green_seconds: 22, yellow_seconds: 3, all_red_seconds: 1 }] },
    { id: 'scenario-plan-2', junction_id: 8, plan_type: 'transit_priority', status: 'reference', cycle_seconds: 54, rationale: 'Scenario timing gives a short priority window to public transport.', phases: [{ name: 'North South', movement: 'north_south', green_seconds: 28, yellow_seconds: 3, all_red_seconds: 1 }, { name: 'East West', movement: 'east_west', green_seconds: 18, yellow_seconds: 3, all_red_seconds: 1 }] },
    { id: 'scenario-plan-3', junction_id: 4, plan_type: 'off_peak', status: 'reference', cycle_seconds: 47, rationale: 'Scenario timing reduces unnecessary waiting during lighter demand.', phases: [{ name: 'North South', movement: 'north_south', green_seconds: 24, yellow_seconds: 3, all_red_seconds: 1 }, { name: 'East West', movement: 'east_west', green_seconds: 15, yellow_seconds: 3, all_red_seconds: 1 }] },
    {"id": "scenario-plan-4", "junction_id": 6, "plan_type": "balanced_urban", "status": "reference", "cycle_seconds": 60, "rationale": "Equal green allocation for balanced urban demand.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 26, "yellow_seconds": 3, "all_red_seconds": 1}, {"name": "East West", "movement": "east_west", "green_seconds": 26, "yellow_seconds": 3, "all_red_seconds": 1}]},
    {"id": "scenario-plan-5", "junction_id": 3, "plan_type": "morning_commuter_peak", "status": "reference", "cycle_seconds": 82, "rationale": "Longer north south green for directional morning demand.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 48, "yellow_seconds": 3, "all_red_seconds": 2}, {"name": "East West", "movement": "east_west", "green_seconds": 24, "yellow_seconds": 3, "all_red_seconds": 2}]},
    {"id": "scenario-plan-6", "junction_id": 3, "plan_type": "evening_commuter_peak", "status": "reference", "cycle_seconds": 82, "rationale": "Longer east west green for directional evening demand.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 24, "yellow_seconds": 3, "all_red_seconds": 2}, {"name": "East West", "movement": "east_west", "green_seconds": 48, "yellow_seconds": 3, "all_red_seconds": 2}]},
    {"id": "scenario-plan-7", "junction_id": 5, "plan_type": "school_zone", "status": "reference", "cycle_seconds": 52, "rationale": "Shorter green windows and longer clearance for a school zone scenario.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 20, "yellow_seconds": 4, "all_red_seconds": 2}, {"name": "East West", "movement": "east_west", "green_seconds": 20, "yellow_seconds": 4, "all_red_seconds": 2}]},
    {"id": "scenario-plan-8", "junction_id": 7, "plan_type": "freight_corridor_priority", "status": "reference", "cycle_seconds": 74, "rationale": "Extended north south green and clearance for freight demand.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 42, "yellow_seconds": 4, "all_red_seconds": 2}, {"name": "East West", "movement": "east_west", "green_seconds": 20, "yellow_seconds": 4, "all_red_seconds": 2}]},
    {"id": "scenario-plan-9", "junction_id": 9, "plan_type": "event_exit_surge", "status": "reference", "cycle_seconds": 86, "rationale": "Extended east west green for event departure demand.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 22, "yellow_seconds": 3, "all_red_seconds": 2}, {"name": "East West", "movement": "east_west", "green_seconds": 54, "yellow_seconds": 3, "all_red_seconds": 2}]},
    {"id": "scenario-plan-10", "junction_id": 2, "plan_type": "market_district", "status": "reference", "cycle_seconds": 72, "rationale": "Balanced green and extended clearance for mixed market traffic.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 30, "yellow_seconds": 4, "all_red_seconds": 2}, {"name": "East West", "movement": "east_west", "green_seconds": 30, "yellow_seconds": 4, "all_red_seconds": 2}]},
    {"id": "scenario-plan-11", "junction_id": 10, "plan_type": "rainy_weather", "status": "reference", "cycle_seconds": 64, "rationale": "Extended clearance for a reduced speed weather scenario.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 25, "yellow_seconds": 4, "all_red_seconds": 3}, {"name": "East West", "movement": "east_west", "green_seconds": 25, "yellow_seconds": 4, "all_red_seconds": 3}]},
    {"id": "scenario-plan-12", "junction_id": 1, "plan_type": "late_night_low_demand", "status": "reference", "cycle_seconds": 36, "rationale": "Short balanced cycle for low overnight demand.", "phases": [{"name": "North South", "movement": "north_south", "green_seconds": 14, "yellow_seconds": 3, "all_red_seconds": 1}, {"name": "East West", "movement": "east_west", "green_seconds": 14, "yellow_seconds": 3, "all_red_seconds": 1}]},
  ];
  const registeredPlans = Array.isArray(plans) ? plans : [];
  const list = [...referencePlans, ...registeredPlans];
  const selected = list.find(function find(plan) { return plan.id === selectedId; }) || list[0] || null;
  const phases = useMemo(function readPhases() { return selected?.phases || []; }, [selected]);
  const scenario = scenarioFor(appliedPlan);

  const scenePlan = useMemo(function makeScenePlan() {
    if (!appliedPlan) return null;
    return { id: appliedPlan.id, name: planLabel(appliedPlan), phases: appliedPlan.phases || [] };
  }, [appliedPlan]);
  const schedule = useMemo(function makeSchedule() { return buildSignalSchedule(scenePlan, scenario); }, [scenePlan, scenario]);

  const nsStage = live.axis === 'NS' ? live.stage : 'red';
  const ewStage = live.axis === 'EW' ? live.stage : 'red';
  const nsCount = live.axis === 'NS' && live.stage !== 'red' ? live.secondsRemaining : live.nsWait;
  const ewCount = live.axis === 'EW' && live.stage !== 'red' ? live.secondsRemaining : live.ewWait;
  const position = live.cycle > 0 ? Math.min(100, (live.time / live.cycle) * 100) : 0;
  const totalGreen = phases.reduce(function sum(total, phase) { return total + Number(phase.green_seconds || 0); }, 0);
  const lostTime = Math.max(0, Number(selected?.cycle_seconds || 0) - totalGreen);

  async function refreshPlans() {
    setRefreshing(true);
    try { await reload(); } finally { setRefreshing(false); }
  }

  function publishPlanImpact(plan) {
    const type = scenarioFor(plan);
    const label = type === 'signal_priority' ? 'Signal priority sensitivity' : type === 'demand_surge' ? 'Higher demand' : 'Balanced flow';
    const activePlan = {
      id: plan.id, public_id: plan.public_id || null,
      name: plan.name || planLabel(plan),
      plan_type: plan.plan_type || 'manual', junction_id: Number(plan.junction_id) || null,
      cycle_seconds: Number(plan.cycle_seconds) || (plan.phases || []).reduce(function sum(total, phase) { return total + Number(phase.green_seconds || 0) + Number(phase.yellow_seconds || 0) + Number(phase.all_red_seconds || 0); }, 0),
      phases: Array.isArray(plan.phases) ? plan.phases.map(function copy(phase) { return { ...phase }; }) : [],
      rationale: plan.rationale || '', applied_at: new Date().toISOString(),
    };
    try {
      localStorage.setItem('urbansarthi.activeTrafficScenario', type);
      localStorage.setItem('urbansarthi.activeSignalPlan', JSON.stringify(activePlan));
    } catch (error) { /* the same tab event still shares the plan in this session */ }
    window.dispatchEvent(new CustomEvent('urbansarthi:traffic-scenario', { detail: { scenario: type, label } }));
    window.dispatchEvent(new CustomEvent('urbansarthi:signal-plan', { detail: activePlan }));
    return label;
  }

  async function simulateSelected() {
    if (!selected) return notify('Select an existing scenario first.');
    setBusy(true); setApplying(true); setNotice('');
    try {
      await new Promise(resolve => setTimeout(resolve, 350));
      if (typeof selected.id === 'string' && selected.id.startsWith('scenario-plan-')) {
        const green = (selected.phases || []).reduce(function sum(total, phase) { return total + Number(phase.green_seconds || 0); }, 0);
        const scenarioLabel = publishPlanImpact(selected);
        setAppliedPlan(selected); setRevision(v => v + 1); setPlaying(true);
        setNotice(`Scenario applied to Traffic Simulation with a ${selected.cycle_seconds}s cycle and ${green}s of green time. No physical signal controller is changed.`);
        notify(`Scenario published · ${scenarioLabel}`);
        return;
      }
      const result = await api.post(`/signals/plans/${selected.id}/simulate`, {});
      const scenarioLabel = publishPlanImpact(selected);
        setAppliedPlan(selected); setRevision(v => v + 1); setPlaying(true);
      setNotice('Scenario applied to Traffic Simulation. No physical signal controller is changed.');
      notify(result?.engine ? `Simulation complete · ${result.engine}` : `Scenario published · ${scenarioLabel}`);
      reload();
    } catch (err) { notify('The operation could not be completed. Please try again.'); }
    finally { setBusy(false); setApplying(false); }
  }

  async function createPlan(event) {
    event.preventDefault();
    if (!junctionId) return notify('Choose a junction returned by the API.');
    setBusy(true);
    try {
      await api.post('/signals/plans', { junction_id: Number(junctionId), plan_type: 'manual', rationale: name, phases: [
        { name: 'North–South', movement: 'north_south', green_seconds: 26, yellow_seconds: 3, all_red_seconds: 1, demand_weight: 1 },
        { name: 'East–West', movement: 'east_west', green_seconds: 18, yellow_seconds: 3, all_red_seconds: 1, demand_weight: 1 },
      ] });
      notify('Timing plan created.'); setCreateOpen(false); await reload();
    } catch (err) { notify('The operation could not be completed. Please try again.'); }
    finally { setBusy(false); }
  }

  function pickPlan(id) {
    setSelectedId(id);
    setNotice('');
  }

  function togglePlaying() {
    setPlaying(!playing);
  }

  function toggleCreate() {
    setCreateOpen(!createOpen);
  }

  function openSimulation() {
    navigate('/authority/traffic-simulation');
  }

  return <main className="monitor-page digital-twin-page sp-page">
    <PageIntro eyebrow="TRAFFIC SYSTEMS / SIGNAL PLANS" title="Traffic Signal Plans" description="Explore junction timing strategies, watch every phase change on a live 3D junction, and publish a reviewed what if scenario to Traffic Simulation. Nothing is sent to physical traffic lights." action={<>
      <button className="utility" onClick={openSimulation}><Play size={14} /> Open simulation</button>
      <button className="utility" onClick={refreshPlans} disabled={refreshing}><RefreshCw size={14} className={refreshing ? 'monitor-spin' : ''} /> Refresh plans</button>
      <button className="primary" onClick={simulateSelected} disabled={busy || !selected}>{busy ? <LoaderCircle size={15} className="monitor-spin" /> : <Play size={15} />}{busy ? 'Applying' : 'Apply selected plan'}</button>
    </>} />
    {notice && <div className="notice"><Check size={15} />{notice}</div>}

    <div className="signals-grid">
      <section className="panel plan-list"><div className="panel-head"><div><div className="eyebrow">AVAILABLE SCENARIOS</div><h3>Timing strategies</h3></div><button className="icon-btn" onClick={refreshPlans} aria-label="Refresh plans"><SlidersHorizontal size={16} /></button></div>
        {list.length ? list.map(function renderPlan(plan) {
          return <button className={`plan ${selected?.id === plan.id ? 'selected' : ''}`} key={plan.id} disabled={busy} onClick={function pick() { pickPlan(plan.id); }}><span className="radio-dot" /><span className="plan-copy"><b>{planLabel(plan)}</b><small>Junction {plan.junction_id}</small></span><span className="impact"><b>{seconds(plan.cycle_seconds)} cycle</b><small>{plan.status === 'reference' ? 'Preset simulation' : plan.status}</small></span></button>;
        }) : <EmptyState title="No timing plans yet" description="No timing plans were returned. Register a junction and create a timing plan to get started." />}
        <button className="create-plan" onClick={toggleCreate} disabled={!Array.isArray(junctions) || junctions.length === 0}><Plus size={14} /> Create a new timing plan</button>
        {createOpen && <form className="create-plan-form" onSubmit={createPlan}><label>Junction<select value={junctionId} onChange={function change(e) { setJunctionId(e.target.value); }} required><option value="">Select junction</option>{(junctions || []).map(function renderJunction(j) { return <option key={j.id} value={j.id}>{j.name} · ID {j.id}</option>; })}</select></label><label>Plan rationale<input value={name} onChange={function change(e) { setName(e.target.value); }} maxLength={3000} required /></label><button className="primary" type="submit" disabled={busy}>{busy ? <><LoaderCircle size={14} className="monitor-spin" /> Creating</> : 'Create timing plan'}</button></form>}
      </section>
      <section className="panel preview"><div className="panel-head"><div><div className="eyebrow">SCENARIO DETAILS</div><h3>{selected ? `Junction ${selected.junction_id} · ${planLabel(selected)}` : 'Select a plan'}</h3></div><span className="simulation">{selected ? (selected.status === 'reference' ? 'Preset simulation' : selected.status) : 'No plan selected'}</span></div>
        {selected ? <>
          <div className="preview-stats"><div><small>Cycle length</small><b>{seconds(selected.cycle_seconds)}</b></div><div><small>Green time</small><b>{totalGreen}s</b></div><div><small>Yellow and all red</small><b>{lostTime}s</b></div><div><small>Phases</small><b>{phases.length}</b></div></div>
          <div className="plan-rationale"><Zap size={16} /><span><b>Scenario rationale</b><small>{selected.rationale || 'No rationale was supplied.'}</small></span></div>
          <div className="phase-list">{phases.map(function renderPhase(phase, i) { return <div key={`${phase.name}-${i}`}><b>{phase.name || phase.movement}</b><span>{phase.movement}</span><strong>{seconds(phase.green_seconds)} green · {seconds(phase.yellow_seconds)} amber · {seconds(phase.all_red_seconds)} all red</strong></div>; })}</div>
          <button className="primary sp-apply" disabled={busy} onClick={simulateSelected}>{applying ? <LoaderCircle className="monitor-spin" size={18}/> : <Play size={18}/>} {applying ? "Applying plan…" : "Apply selected plan"}</button>
          <p className="api-note">This is a what if scenario. It does not change physical traffic lights.</p>
        </> : <EmptyState title="No scenario selected" description="Connect a junction and create a timing scenario to preview its phase timings." />}
      </section>
    </div>
    <div className="sp-result" aria-busy={applying}>{applying ? <div className="sp-loading" role="status"><LoaderCircle className="monitor-spin" size={30}/> Applying signal timing…</div> : !appliedPlan ? <div className="sp-loading">Select a timing strategy above and apply it to start the junction simulation.</div> : <>
{appliedPlan ? <section className="sp-hero" aria-label="Live 3D signal preview">
      <div className="sp-hero-head">
        <div className="sp-hero-title">
          <span className="sp-eyebrow">LIVE JUNCTION PREVIEW</span>
          <h3>Junction {appliedPlan.junction_id} · {planLabel(appliedPlan)}</h3>
        </div>
        <div className="sp-hero-tags">
          <span className="sp-tag sp-tag-accent">{SCENARIO_CHIP[scenario]}</span>
          <span className="sp-tag">{appliedPlan.status === 'reference' ? 'Preset simulation' : appliedPlan.status}</span>
          <span className="sp-tag">Cycle {schedule.cycle}s</span>
          <button type="button" className="sp-play" onClick={togglePlaying}>{playing ? <Pause size={14} /> : <Play size={14} />}{playing ? 'Pause' : 'Play'}</button>
        </div>
      </div>
      <div className="sp-stage">
        <SignalStage3D key={revision} schedule={schedule} scenario={scenario} playing={playing} onSignal={setLive} />
      </div>
      <div className="sp-console">
        <div className="sp-heads">
          <SignalHead label="NORTH SOUTH" stage={nsStage} count={nsCount} />
          <SignalHead label="EAST WEST" stage={ewStage} count={ewCount} />
        </div>
        <div className="sp-timeline">
          <div className="sp-timeline-head"><b>Signal cycle</b><span>{Math.round(live.time)}s of {schedule.cycle}s</span></div>
          <TimelineRow schedule={schedule} axis="NS" label="N/S" position={position} />
          <TimelineRow schedule={schedule} axis="EW" label="E/W" position={position} />
          <div className="sp-legend"><span><i className="sp-dot sp-dot-green" />Green</span><span><i className="sp-dot sp-dot-yellow" />Yellow</span><span><i className="sp-dot sp-dot-red" />Red</span></div>
        </div>
      </div>
    </section> : null}
</>}</div>
  </main>;
}
