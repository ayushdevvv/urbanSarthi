import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Box, Pause, Play, RotateCcw, SlidersHorizontal } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import GridMap from '../../components/traffic/GridMap.jsx';
import LineCompare from '../../components/traffic/LineCompare.jsx';
import InlineLoadingIndicator from '../../components/shared/InlineLoadingIndicator.jsx';
import { ErrorNotice } from '../../components/shared/Toast.jsx';
import forecast from '../../data/queueForecast.json';
import { gridRoad } from '../../services/gridRoads.js';
import { byBenefit, green, loadComparisons, mergePlans, readCustom, verdict } from '../../services/signalPlans.js';
import { formatChange, formatNumber } from '../../utils/format.js';

const TrafficSimulationScene = lazy(() => import('./TrafficSimulationScene.jsx'));
const BEFORE = '#8b7355', AFTER = '#1f8a62';
const KPIS = [['avg_wait_s', 'Average wait', (v) => `${Math.round(v)} s`], ['avg_queue', 'Average queue', (v) => `${Math.round(v)} vehicles`], ['co2_kg', 'CO₂', (v) => `${formatNumber(v)} kg`], ['pm_g', 'Soot and dust (PM)', (v) => `${formatNumber(v)} g`], ['nox_g', 'NOₓ', (v) => `${formatNumber(v)} g`]];
const waiting = (frame) => Math.round(frame.roads.reduce((sum, [queue]) => sum + queue, 0));

export default function TrafficSimulationPage() {
  const [params, setParams] = useSearchParams();
  const [plans, setPlans] = useState(null);
  const [error, setError] = useState('');
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [show3d, setShow3d] = useState(false);
  useEffect(() => { loadComparisons().then((data) => { const custom = readCustom(); setPlans([...mergePlans(data).sort(byBenefit), ...(custom ? [custom] : [])]); }).catch(() => setError('The simulation results didn’t load. Check your connection and reload the page.')); }, []);
  const plan = plans?.find((item) => item.id === params.get('plan')) || plans?.[0];
  const last = plan ? plan.frames.length - 1 : 12;
  useEffect(() => {
    if (!playing) return undefined;
    const timer = window.setInterval(() => setStep((old) => Math.min(last, old + 1)), 900);
    return () => window.clearInterval(timer);
  }, [playing, last]);
  useEffect(() => { if (step >= last) setPlaying(false); }, [step, last]);
  const series = useMemo(() => (plan ? [{ name: 'Fixed timing', color: BEFORE, dashed: true, values: plan.baseFrames.map(waiting) }, { name: plan.name, color: AFTER, values: plan.frames.map(waiting) }] : []), [plan]);

  if (error) return <ErrorNotice message={error}/>;
  if (!plan) return <section className="panel us-pad"><InlineLoadingIndicator label="Loading the simulation…"/></section>;
  const minutes = plan.frames.map((frame) => frame.minute), result = verdict(plan);
  const worst = plan.baseFrames[step].roads.map(([queue], index) => ({ id: plan.roads[index], before: queue, after: plan.frames[step].roads[index][0] })).sort((a, b) => b.before + b.after - a.before - a.after).slice(0, 6);
  const choose = (id) => { setParams({ plan: id }, { replace: true }); setStep(0); setPlaying(false); };

  return <div className="us-page">
    <PageIntro title="Traffic Simulation" description="The same vehicles, run twice for one hour: once with fixed signals, once with the plan you pick." action={<Link className="utility" to="/authority/signal-plans"><SlidersHorizontal size={15}/>All signal plans</Link>}/>
    <section className="panel us-sim-controls">
      <div className="us-field"><label htmlFor="sim-plan">Signal plan</label><select id="sim-plan" value={plan.id} onChange={(event) => choose(event.target.value)}>{plans.map((item) => <option key={item.id} value={item.id}>{item.name} (wait {formatChange(item.change_percent.avg_wait_s)})</option>)}</select></div>
      <p><b>{plan.demand_label}</b><span>Green time: north–south {green(plan, 'north')} s, east–west {green(plan, 'east')} s. Fixed timing gives both 42 s.</span></p>
      <div className="us-row-actions"><button className="primary" type="button" onClick={() => { if (step >= last) setStep(0); setPlaying(!playing); }}>{playing ? <Pause size={16}/> : <Play size={16}/>}{playing ? 'Pause' : step >= last ? 'Play again' : 'Play the hour'}</button>{step > 0 && <button className="icon-btn" type="button" aria-label="Back to the start" onClick={() => { setStep(0); setPlaying(false); }}><RotateCcw size={16}/></button>}</div>
    </section>
    <p className={`us-verdict is-${result.tone}`}><b>{result.short}</b>{result.text}</p>
    <div className="us-kpis">{KPIS.map(([key, label, show]) => { const change = plan.change_percent[key]; return <div key={key} className="panel"><small>{label}</small><b className={Math.abs(change) < 1 ? '' : change < 0 ? 'is-good' : 'is-bad'}>{formatChange(change)}</b><span>{show(plan.baseline[key])} → {show(plan.plan[key])}</span></div>; })}</div>
    <section className="panel">
      <div className="panel-head"><h3>Vehicles waiting, minute {minutes[step]}</h3><span className="us-muted">Sample 4 × 4 city grid, 80 roads</span></div>
      <input className="us-slider" type="range" min="0" max={last} value={step} onChange={(event) => { setStep(Number(event.target.value)); setPlaying(false); }} aria-label="Minute" aria-valuetext={`Minute ${minutes[step]}`}/>
      <div className="us-sim-maps">{[['Fixed timing', plan.baseFrames, BEFORE, 0], [plan.name, plan.frames, AFTER, 1]].map(([name, frames, color, index]) => <div key={index}><header><i style={{ background: color }}/><span>{name}</span><b>{waiting(frames[step])} waiting</b></header><GridMap roads={plan.roads} frame={frames[step]} label={name}/></div>)}</div>
      <div className="us-map-legend is-roads"><span><i style={{ background: '#7fb79a' }}/>Under 0.8 waiting</span><span><i style={{ background: '#e0a92e', height: 5 }}/>0.8 to 2</span><span><i style={{ background: '#c8452f', height: 8 }}/>Over 2, on average</span></div>
      <LineCompare series={series} minutes={minutes} marker={step} onPick={(index) => { setStep(index); setPlaying(false); }}/>
      <p className="us-pad us-muted">The maps and lines replay one typical run, averaged over every 5 minutes. The percentages above are averages of {plan.runs} runs with different random traffic; the change in waiting ranged from {formatChange(plan.change_range.avg_wait_s[0])} to {formatChange(plan.change_range.avg_wait_s[1])}.</p>
    </section>
    <section className="panel"><div className="panel-head"><h3>Longest queues around minute {minutes[step]}</h3></div><table className="us-table"><thead><tr><th>Road</th><th>Fixed</th><th>Plan</th></tr></thead><tbody>{worst.map((row) => { const road = gridRoad(row.id); return <tr key={row.id}><td><b>{road.name}</b><small>{road.direction}</small></td><td>{formatNumber(row.before, 1)}</td><td>{formatNumber(row.after, 1)}</td></tr>; })}</tbody></table></section>
    <section className="panel"><div className="panel-head"><div><h3>One junction in 3D</h3><p className="us-muted">Shows how the selected plan’s lights cycle. It is an illustration: the results above come from the full simulation.</p></div>{!show3d && <button className="utility" type="button" onClick={() => setShow3d(true)}><Box size={16}/>Open 3D view</button>}</div>
      {show3d && <Suspense fallback={<div className="us-pad"><InlineLoadingIndicator label="Building the 3D junction…"/></div>}><TrafficSimulationScene embedded roads={[]} frame={{ minute: minutes[step], queue_total: waiting(plan.frames[step]), heavy_roads: 1 }} signalPlan={plan} playing/></Suspense>}
    </section>
    <section className="panel">
      <div className="panel-head"><div><h3>Can we see a jam coming?</h3><p className="us-muted">Our trained model watched the first 75 minutes of a run it had never seen, then predicted the next hour.</p></div></div>
      <LineCompare minutes={forecast.timeline.map((row) => row.minute)} marker={6} series={[{ name: 'What happened', color: BEFORE, dashed: true, values: forecast.timeline.map((row) => row.recorded_queue_total) }, { name: 'Our forecast', color: '#3b6fb5', values: forecast.timeline.map((row) => row.queue_total) }]}/>
      <ul className="us-facts"><li><b>{forecast.metrics.level_accuracy_percent}%</b> of roads get the right jam level 30 minutes ahead, across 8 unseen runs. At 60 minutes it is {forecast.horizon_60.level_accuracy_percent}%.</li><li><b>{Math.round((1 - forecast.metrics.rmse_vehicles / forecast.metrics.no_change_guess_rmse_vehicles) * 100)}% smaller</b> typical error than guessing “nothing will change”.</li><li>It sees the jam coming but <b>underestimates how big it gets</b> after 45 minutes.</li></ul>
    </section>
    <details className="us-about"><summary>How the simulation works</summary><p>We use Eclipse SUMO, an open-source traffic simulator, on a made-up grid of 16 signalled junctions with one-lane roads. Traffic is 52% cars, 38% two-wheelers, 6% trucks and 4% buses. Every plan and the fixed timing get exactly the same vehicles. Emissions come from SUMO’s HBEFA 4 engine tables for Euro 4 and Euro 6 vehicles, so treat the percentages as more reliable than the totals. This is not a real junction: a city would first need its own road map and traffic counts.</p></details>
  </div>;
}
