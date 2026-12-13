import { useEffect, useRef, useState } from 'react';

const VIEWS = [
  { key: 'hero', label: 'Hero' },
  { key: 'top', label: 'Top' },
  { key: 'pole', label: 'Signal' },
  { key: 'driver', label: 'Driver' },
  { key: 'orbit', label: 'Orbit' },
];
const RATES = [1, 2, 3];
const DEMAND = { baseline: 0.15, demand_surge: 0.26, signal_priority: 0.2 };

// The 3D stage for the Signal Plans page. It is a separate scene from the city view in Traffic Simulation.
export default function SignalStage3D(props) {
  const hostRef = useRef(null);
  const sceneRef = useRef(null);
  const scheduleRef = useRef(props.schedule);
  const demandRef = useRef(DEMAND[props.scenario] || 0.2);
  const onSignalRef = useRef(props.onSignal);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState('hero');
  const [rate, setRate] = useState(1);
  const [stats, setStats] = useState({ vehicles: 0, waiting: 0, speed: 0, passed: 0 });
  const signature = JSON.stringify(props.schedule.phases.map(function pick(p) { return [p.axis, p.green, p.yellow, p.allRed]; }));
  const lastSignature = useRef(signature);

  scheduleRef.current = props.schedule;
  demandRef.current = DEMAND[props.scenario] || 0.2;
  onSignalRef.current = props.onSignal;

  useEffect(function createScene() {
    let cancelled = false;
    let created = null;
    import('../../services/signal3d/signalScene.js').then(function loaded(module) {
      if (cancelled || !hostRef.current) return;
      try {
        created = module.createSignalScene(hostRef.current, {
          schedule: scheduleRef.current,
          demand: demandRef.current,
          onSignal: function handleSignal(next) { if (onSignalRef.current) onSignalRef.current(next); },
          onStats: setStats,
        });
      } catch (error) {
        setFailed(true);
        return;
      }
      sceneRef.current = created;
      setReady(true);
    }).catch(function failedLoad() { if (!cancelled) setFailed(true); });
    return function cleanup() {
      cancelled = true;
      sceneRef.current = null;
      if (created) created.dispose();
    };
  }, []);

  useEffect(function syncPlaying() { if (sceneRef.current) sceneRef.current.setPlaying(props.playing); }, [props.playing, ready]);
  useEffect(function syncSchedule() {
    if (!sceneRef.current) return;
    const changed = lastSignature.current !== signature;
    lastSignature.current = signature;
    sceneRef.current.setSchedule(props.schedule, changed);
  }, [signature, ready]);
  useEffect(function syncDemand() { if (sceneRef.current) sceneRef.current.setDemand(demandRef.current); }, [props.scenario, ready]);
  useEffect(function syncRate() { if (sceneRef.current) sceneRef.current.setRate(rate); }, [rate, ready]);

  function chooseView(next) {
    setView(next);
    if (sceneRef.current) sceneRef.current.setView(next);
  }

  return <div className="sp3-stage" role="img" aria-label="3D signal control view of the junction">
    <div className="sp3-host" ref={hostRef} />
    <div className="sp3-bar sp3-bar-left">
      {VIEWS.map(function renderView(item) {
        return <button type="button" key={item.key} className={`sp3-btn ${view === item.key ? 'is-active' : ''}`} onClick={function pick() { chooseView(item.key); }}>{item.label}</button>;
      })}
    </div>
    <div className="sp3-bar sp3-bar-right">
      {RATES.map(function renderRate(item) {
        return <button type="button" key={item} className={`sp3-btn ${rate === item ? 'is-active' : ''}`} onClick={function pick() { setRate(item); }}>{item}x</button>;
      })}
    </div>
    <div className="sp3-chips">
      <div className="sp3-chip"><small>ON ROAD</small><b>{stats.vehicles}</b></div>
      <div className="sp3-chip"><small>WAITING</small><b>{stats.waiting}</b></div>
      <div className="sp3-chip"><small>AVERAGE SPEED</small><b>{stats.speed} km/h</b></div>
      <div className="sp3-chip"><small>CLEARED</small><b>{stats.passed}</b></div>
    </div>
    {!ready && !failed && <div className="sp3-overlay"><span className="sp3-spinner" />Building the signal room</div>}
    {failed && <div className="sp3-overlay">The 3D view could not start on this device. Turn on hardware acceleration in the browser and reload.</div>}
  </div>;
}
