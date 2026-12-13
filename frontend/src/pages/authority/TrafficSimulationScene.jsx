import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildSignalSchedule } from '../../services/trafficSignalMotion.js';
import './traffic-scene-3d.css';

const VIEWS = [
  { key: 'aerial', label: 'Aerial' },
  { key: 'top', label: 'Top' },
  { key: 'street', label: 'Street' },
  { key: 'signal', label: 'Signal' },
  { key: 'orbit', label: 'Orbit' },
];
const RATES = [1, 2, 3];

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

// Vehicle arrival rate per second of simulated time for one approach, taken from the model queue for that road.
function demandFor(queue, surge) {
  const known = Number.isFinite(queue) && queue > 0;
  const load = known ? clamp(queue / 30, 0.15, 1) : 0.35;
  return (0.08 + 0.32 * load) * (surge ? 1.18 : 1);
}

export default function TrafficSimulationScene({ roads = [], frame, scenario = 'baseline', signalPlan = null, playing = false, areaName = 'Selected area', onSignal = null, embedded = false }) {
  const hostRef = useRef(null);
  const sceneRef = useRef(null);
  const labelN = useRef(null);
  const labelS = useRef(null);
  const labelW = useRef(null);
  const labelE = useRef(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState('night');
  const [view, setView] = useState('aerial');
  const [rate, setRate] = useState(2);
  const [signal, setSignal] = useState({ axis: 'NS', stage: 'green', secondsRemaining: 0 });
  const [stats, setStats] = useState({ vehicles: 0, stopped: 0, speed: 0, passed: 0 });

  const schedule = useMemo(function makeSchedule() { return buildSignalSchedule(signalPlan, scenario); }, [signalPlan, scenario]);
  const signalSignature = useMemo(function makeSignature() { return JSON.stringify(signalPlan?.phases || []); }, [signalPlan]);
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;
  const lastSignature = useRef(signalSignature);
  const onSignalRef = useRef(onSignal);
  onSignalRef.current = onSignal;

  const directions = useMemo(function makeDirections() {
    const source = roads || [];
    return [
      { key: 'N', road: source[0] || source[4] },
      { key: 'S', road: source[1] || source[5] },
      { key: 'W', road: source[2] || source[6] },
      { key: 'E', road: source[3] || source[7] },
    ].map(function normalise(item) {
      return { ...item, queue: Math.max(0, Number(item.road?.queue || 0)) };
    });
  }, [roads]);
  const demand = useMemo(function makeDemand() {
    const surge = scenario === 'demand_surge';
    const out = {};
    directions.forEach(function each(item) { out[item.key] = demandFor(item.queue, surge); });
    return out;
  }, [directions, scenario]);
  const demandRef = useRef(demand);
  demandRef.current = demand;
  const pedestrianCount = Math.min(18, 6 + Number(frame?.heavy_roads || 0) * 2);
  const pedestrianRef = useRef(pedestrianCount);
  pedestrianRef.current = pedestrianCount;

  const labels = {
    N: directions.find(function find(item) { return item.key === 'N'; })?.road?.road || 'North approach',
    S: directions.find(function find(item) { return item.key === 'S'; })?.road?.road || 'South approach',
    W: directions.find(function find(item) { return item.key === 'W'; })?.road?.road || 'West approach',
    E: directions.find(function find(item) { return item.key === 'E'; })?.road?.road || 'East approach',
  };

  // Create the 3D scene once. The three.js code is loaded on demand so other pages stay light.
  useEffect(function createScene() {
    let cancelled = false;
    let created = null;
    import('../../services/traffic3d/scene3d.js').then(function loaded(module) {
      if (cancelled || !hostRef.current) return;
      try {
        created = module.createTrafficScene3D(hostRef.current, {
          schedule: scheduleRef.current,
          demand: demandRef.current,
          pedestrians: pedestrianRef.current,
          mode: 'night',
          onSignal: function handleSignal(next) { setSignal(next); if (onSignalRef.current) onSignalRef.current(next); },
          onStats: setStats,
        });
      } catch (error) {
        setFailed(true);
        return;
      }
      created.setLabels({ N: labelN.current, S: labelS.current, W: labelW.current, E: labelE.current });
      sceneRef.current = created;
      setReady(true);
    }).catch(function failedLoad() { if (!cancelled) setFailed(true); });
    return function cleanup() {
      cancelled = true;
      sceneRef.current = null;
      if (created) created.dispose();
    };
  }, []);

  useEffect(function syncPlaying() { if (sceneRef.current) sceneRef.current.setPlaying(playing); }, [playing, ready]);
  useEffect(function syncSchedule() {
    if (!sceneRef.current) return;
    const changed = lastSignature.current !== signalSignature;
    lastSignature.current = signalSignature;
    sceneRef.current.setSchedule(schedule, changed);
  }, [schedule, signalSignature, ready]);
  useEffect(function syncDemand() { if (sceneRef.current) sceneRef.current.setDemand(demand); }, [demand, ready]);
  useEffect(function syncPeople() { if (sceneRef.current) sceneRef.current.setPedestrians(pedestrianCount); }, [pedestrianCount, ready]);
  useEffect(function syncMode() { if (sceneRef.current) sceneRef.current.setMode(mode); }, [mode, ready]);
  useEffect(function syncRate() { if (sceneRef.current) sceneRef.current.setRate(rate); }, [rate, ready]);

  function chooseView(next) {
    setView(next);
    if (sceneRef.current) sceneRef.current.setView(next);
  }
  function toggleMode() { setMode(mode === 'night' ? 'day' : 'night'); }
  function chooseRate(next) { setRate(next); }

  const axisStage = function axisStage(axis) { return signal.axis === axis ? signal.stage : 'red'; };
  const nsStage = axisStage('NS');
  const ewStage = axisStage('EW');
  const stageClass = function stageClass(stage) { return stage === 'green' ? 'go' : stage === 'yellow' ? 'caution' : 'stop'; };

  return <section className={`panel traffic-sim-scene traffic3d-scene ${playing ? 'is-playing' : ''} ${embedded ? 'is-embedded' : ''}`} aria-label="Animated 3D traffic intersection">
    {!embedded && <div className="traffic-sim-scene-head">
      <div><span className="eyebrow">TRAFFIC NETWORK PLAYBACK</span><h3>{areaName} · Intersection activity</h3><p>Vehicles follow their lanes, queue at red and move off on green. Drag to look around, scroll to zoom.</p></div>
      <div className="traffic-sim-live"><i/>{playing ? 'PLAYING' : 'PAUSED'} <b>MIN {frame?.minute ?? 0}</b></div>
    </div>}
    <div className="traffic-sim-scene-canvas traffic3d-frame">
      <div className="traffic3d-stage" role="img" aria-label={`3D road network at simulation minute ${frame?.minute ?? 0}; north south ${nsStage}, east west ${ewStage}`}>
        <div className="traffic3d-host" ref={hostRef}/>
        <div className="traffic3d-label" ref={labelN}>N · {labels.N}</div>
        <div className="traffic3d-label" ref={labelS}>S · {labels.S}</div>
        <div className="traffic3d-label" ref={labelW}>W · {labels.W}</div>
        <div className="traffic3d-label" ref={labelE}>E · {labels.E}</div>
        <div className="traffic3d-bar traffic3d-bar-left">
          {VIEWS.map(function renderView(item) {
            return <button type="button" key={item.key} className={`traffic3d-btn ${view === item.key ? 'is-active' : ''}`} onClick={function pick() { chooseView(item.key); }}>{item.label}</button>;
          })}
        </div>
        <div className="traffic3d-bar traffic3d-bar-right">
          <button type="button" className="traffic3d-btn" onClick={toggleMode}>{mode === 'night' ? 'Day' : 'Night'}</button>
          {RATES.map(function renderRate(item) {
            return <button type="button" key={item} className={`traffic3d-btn ${rate === item ? 'is-active' : ''}`} onClick={function pick() { chooseRate(item); }}>{item}x</button>;
          })}
        </div>
        <div className="traffic3d-chips">
          <div className="traffic3d-chip"><small>ON ROAD</small><b>{stats.vehicles}</b></div>
          <div className="traffic3d-chip"><small>WAITING</small><b>{stats.stopped}</b></div>
          <div className="traffic3d-chip"><small>AVERAGE SPEED</small><b>{stats.speed} km/h</b></div>
          <div className="traffic3d-chip"><small>PEDESTRIANS</small><b>{pedestrianCount}</b></div>
          <div className="traffic3d-chip traffic3d-chip-model"><small>QUEUED VEHICLES MODEL</small><b>{Number(frame?.queue_total || 0).toLocaleString('en-IN')}</b></div>
        </div>
        {!ready && !failed && <div className="traffic3d-overlay"><span className="traffic3d-spinner"/>Building the 3D junction</div>}
        {failed && <div className="traffic3d-overlay">The 3D view could not start on this device. Turn on hardware acceleration in the browser and reload.</div>}
      </div>
    </div>
    {!embedded && <div className="traffic-sim-scene-footer">
      <div className="traffic-sim-signal-summary"><span className={stageClass(nsStage)}><i/>{signal.axis === 'NS' ? `N/S ${signal.stage.toUpperCase()}` : 'N/S RED'}</span><span className={stageClass(ewStage)}><i/>{signal.axis === 'EW' ? `E/W ${signal.stage.toUpperCase()}` : 'E/W RED'}</span><small>{signalPlan?.name ? `${signalPlan.name} · ` : ''}Cycle {schedule.cycle}s · {signal.secondsRemaining}s remaining in phase</small></div>
      <div className="traffic-sim-road-key"><span><i className="light-road"/> Road network</span><span><i className="light-car"/> Vehicles</span><span><i className="light-person"/> Pedestrian zones</span></div>
    </div>}
  </section>;
}
