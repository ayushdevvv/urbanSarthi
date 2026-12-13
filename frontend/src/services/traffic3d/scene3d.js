import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createTrafficEngine } from './engine.js';
import { buildWorld } from './world.js';
import { createAssets, disposeAssets, createVehicleObject, createPedestrianObject } from './models.js';
import { poseAt } from './layout.js';
import { nextGreenStart } from '../trafficSignalMotion.js';

const SIDEWALK = 1.6;
const LABEL_SPOTS = { N: [47, 26, -330], S: [-47, 26, 330], W: [-330, 26, -48], E: [330, 26, 48] };

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function smooth(t) { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); }

export function createTrafficScene3D(container, options = {}) {
  const small = window.matchMedia && window.matchMedia('(max-width: 760px)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'traffic3d-canvas';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTexture;

  const camera = new THREE.PerspectiveCamera(36, 1.9, 8, 6000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = false;
  controls.minDistance = 140;
  controls.maxDistance = 1500;
  controls.maxPolarAngle = 1.5;
  controls.autoRotateSpeed = 0.7;

  const world = buildWorld(scene, renderer, { small });
  const assets = createAssets();
  const engine = createTrafficEngine({ schedule: options.schedule });
  const actors = new THREE.Group();
  scene.add(actors);

  const state = {
    playing: false, rate: 2, mode: 'night', view: 'aerial', disposed: false, visible: true,
    labels: null, lastEmit: 0, tween: null, size: [1, 1], raf: 0, last: performance.now(),
  };
  const vehicleObjects = new Map();
  const pedObjects = [];

  function fitDistance() {
    const aspect = state.size[0] / Math.max(1, state.size[1]);
    return clamp(400 / (Math.tan((camera.fov * Math.PI) / 360) * aspect), 700, 1350);
  }

  function presetFor(name) {
    const r = fitDistance();
    if (name === 'top') return { pos: new THREE.Vector3(0, r * 1.04, 1), target: new THREE.Vector3(0, 0, 0), rotate: false };
    if (name === 'signal') return { pos: new THREE.Vector3(118, 62, -300), target: new THREE.Vector3(58, 33, -130), rotate: false };
    if (name === 'street') return { pos: new THREE.Vector3(48, 30, 330), target: new THREE.Vector3(0, 16, -60), rotate: false };
    const sph = new THREE.Spherical(r, 0.96, name === 'orbit' ? 0.5 : 0.52);
    return { pos: new THREE.Vector3().setFromSpherical(sph), target: new THREE.Vector3(0, 0, 0), rotate: name === 'orbit' };
  }

  function setView(name, instant = false) {
    state.view = name;
    const preset = presetFor(name);
    controls.autoRotate = false;
    if (instant) {
      camera.position.copy(preset.pos);
      controls.target.copy(preset.target);
      controls.autoRotate = preset.rotate;
      controls.update();
      return;
    }
    state.tween = { t: 0, dur: 1.2, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), preset };
  }
  controls.addEventListener('start', function cancel() { state.tween = null; });

  function resize() {
    const w = Math.max(2, container.clientWidth);
    const h = Math.max(2, container.clientHeight);
    state.size = [w, h];
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  function setMode(mode) {
    state.mode = mode === 'day' ? 'day' : 'night';
    world.setMode(state.mode);
    assets.beamMat.opacity = state.mode === 'night' ? 0.62 : 0;
    assets.mats.head.emissiveIntensity = state.mode === 'night' ? 3 : 0.9;
    vehicleObjects.forEach(function each(obj) { obj.beam.visible = state.mode === 'night'; });
  }

  setView('aerial', true);
  setMode(options.mode || 'night');
  engine.setPedestrians(options.pedestrians || 8);
  engine.setDemand(options.demand || {});
  engine.warmUp(70);

  function addVehicleObject(v) {
    const obj = createVehicleObject(v.type.key, v.colorSeed, assets);
    obj.beam.visible = state.mode === 'night';
    obj.id = v.id;
    obj.prevTheta = v.theta;
    actors.add(obj.group);
    vehicleObjects.set(v.id, obj);
    return obj;
  }

  function removeVehicleObject(id) {
    const obj = vehicleObjects.get(id);
    if (!obj) return;
    actors.remove(obj.group);
    obj.glow.material.dispose();
    vehicleObjects.delete(id);
  }

  function syncVehicles(dtReal, dtSim) {
    const seen = new Set();
    for (const v of engine.vehicles) {
      seen.add(v.id);
      const obj = vehicleObjects.get(v.id) || addVehicleObject(v);
      obj.group.position.set(v.x, 0, v.z);
      obj.group.rotation.y = -v.theta;
      const ahead = poseAt(v.path, v.s + 5);
      const behind = poseAt(v.path, v.s - 5);
      let dTheta = ahead.theta - behind.theta;
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      const kappa = dTheta / 10;
      const pitchTarget = clamp(v.acc / 60, -1, 1) * 0.045;
      obj.pitch += (pitchTarget - obj.pitch) * Math.min(1, dtReal * 7);
      const rollTarget = clamp(v.v * v.v * kappa * 0.0007, -0.05, 0.05);
      obj.roll += (rollTarget - obj.roll) * Math.min(1, dtReal * 6);
      obj.body.rotation.z = obj.pitch;
      obj.body.rotation.x = obj.roll;
      const steer = Math.atan((obj.spec.wheels[0][0] - obj.spec.wheels[1][0]) * kappa);
      obj.spin += (v.v * dtSim);
      for (const wheel of obj.wheels) {
        wheel.spin.rotation.z = -obj.spin / wheel.radius;
        wheel.pivot.rotation.y = wheel.front ? -steer : 0;
      }
      obj.tail.material = v.braking ? assets.mats.tailOn : assets.mats.tailOff;
      obj.glow.material.opacity = v.braking ? (state.mode === 'night' ? 0.95 : 0.35) : 0;
    }
    vehicleObjects.forEach(function each(obj, id) { if (!seen.has(id)) removeVehicleObject(id); });
  }

  function syncPeds(dtReal) {
    while (pedObjects.length < engine.peds.length) {
      const p = engine.peds[pedObjects.length];
      const obj = createPedestrianObject(p.tone);
      actors.add(obj.group);
      pedObjects.push(obj);
    }
    while (pedObjects.length > engine.peds.length) {
      const obj = pedObjects.pop();
      actors.remove(obj.group);
      obj.materials.forEach(function d(m) { m.dispose(); });
    }
    engine.peds.forEach(function each(p, i) {
      const obj = pedObjects[i];
      const lift = SIDEWALK * smooth(Math.min(Math.abs(p.x) - 94, Math.abs(p.z) - 97) / 8);
      obj.group.position.set(p.x, lift, p.z);
      const facing = p.walking ? p.theta : Math.atan2(-p.z, -p.x);
      obj.group.rotation.y = -facing;
      if (p.walking) p.phase += dtReal * state.rate * 9;
      const swing = p.walking ? Math.sin(p.phase) * 0.75 : 0;
      obj.legs[0].rotation.z = swing;
      obj.legs[1].rotation.z = -swing;
      obj.arms[0].rotation.z = -swing * 0.8;
      obj.arms[1].rotation.z = swing * 0.8;
      obj.group.position.y += p.walking ? Math.abs(Math.sin(p.phase)) * 0.35 : 0;
    });
  }

  const tmp = new THREE.Vector3();
  function updateLabels() {
    if (!state.labels) return;
    const w = state.size[0];
    const h = state.size[1];
    for (const key of Object.keys(LABEL_SPOTS)) {
      const el = state.labels[key];
      if (!el) continue;
      tmp.set(LABEL_SPOTS[key][0], LABEL_SPOTS[key][1], LABEL_SPOTS[key][2]).project(camera);
      const visible = tmp.z < 1 && Math.abs(tmp.x) < 0.98 && Math.abs(tmp.y) < 0.96;
      el.style.opacity = visible ? '1' : '0';
      el.style.transform = `translate(${((tmp.x + 1) / 2) * w}px, ${((1 - tmp.y) / 2) * h}px) translate(-50%, -50%)`;
    }
  }

  function emit(now) {
    if (now - state.lastEmit < 250) return;
    state.lastEmit = now;
    const sig = engine.signal();
    if (options.onSignal) {
      const cycle = engine.schedule.cycle || 1;
      options.onSignal({ ...sig, time: ((engine.time % cycle) + cycle) % cycle, cycle, nsWait: countdownFor('NS', sig), ewWait: countdownFor('EW', sig) });
    }
    if (options.onStats) {
      options.onStats({
        vehicles: engine.vehicles.length,
        stopped: engine.stats.stopped,
        speed: Math.round(engine.stats.avgSpeed * 0.75),
        passed: engine.stats.exited,
      });
    }
  }

  // Seconds shown on the countdown board: time left in the current stage, or time until the next green.
  function countdownFor(axis, sig) {
    if (sig.axis === axis && sig.stage !== 'red') return sig.secondsRemaining;
    const wait = nextGreenStart(engine.time, axis, engine.schedule) - engine.time;
    return Number.isFinite(wait) ? Math.ceil(wait) : 0;
  }

  function frame(now) {
    state.raf = requestAnimationFrame(frame);
    if (state.disposed || !state.visible || document.hidden) { state.last = now; return; }
    const dtReal = Math.min(0.05, (now - state.last) / 1000);
    state.last = now;
    const dtSim = state.playing ? dtReal * state.rate : 0;
    if (dtSim > 0) engine.step(dtSim);
    const sig = engine.signal();
    world.setSignal('NS', sig.axis === 'NS' ? sig.stage : 'red', countdownFor('NS', sig));
    world.setSignal('EW', sig.axis === 'EW' ? sig.stage : 'red', countdownFor('EW', sig));
    syncVehicles(dtReal, dtSim);
    syncPeds(dtReal);
    if (state.tween) {
      const tw = state.tween;
      tw.t = Math.min(1, tw.t + dtReal / tw.dur);
      const e = smooth(tw.t);
      camera.position.lerpVectors(tw.fromPos, tw.preset.pos, e);
      controls.target.lerpVectors(tw.fromTarget, tw.preset.target, e);
      if (tw.t >= 1) { controls.autoRotate = tw.preset.rotate; state.tween = null; }
    }
    controls.update();
    renderer.render(scene, camera);
    updateLabels();
    emit(now);
  }
  state.raf = requestAnimationFrame(frame);

  const visibility = new IntersectionObserver(function onVisible(entries) {
    state.visible = entries.some(function some(e) { return e.isIntersecting; });
  });
  visibility.observe(container);

  function dispose() {
    state.disposed = true;
    cancelAnimationFrame(state.raf);
    resizeObserver.disconnect();
    visibility.disconnect();
    controls.dispose();
    vehicleObjects.forEach(function each(obj) { obj.glow.material.dispose(); });
    pedObjects.forEach(function each(obj) { obj.materials.forEach(function d(m) { m.dispose(); }); });
    world.dispose();
    disposeAssets(assets);
    envTexture.dispose();
    pmrem.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
  }

  return {
    setPlaying(value) { state.playing = !!value; },
    setRate(value) { state.rate = value; },
    setMode,
    setView,
    setSchedule(schedule, resetClock) { engine.setSchedule(schedule); if (resetClock) engine.time = 0; },
    setDemand(demand) { engine.setDemand(demand); },
    setPedestrians(count) { engine.setPedestrians(count); },
    setLabels(map) { state.labels = map; },
    getState() { return { mode: state.mode, view: state.view, rate: state.rate }; },
    engine,
    renderer,
    camera,
    dispose,
  };
}
