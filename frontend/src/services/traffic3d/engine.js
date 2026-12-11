// Micro simulation for the 3D junction.
// Every vehicle follows a fixed lane path, uses the Intelligent Driver Model to keep a safe gap,
// stops at its stop line on red, queues behind the car in front and clears the junction on green.
// Left turners give way to pedestrians on the exit crossing. The engine has no rendering code.

import { signalStateAt, nextGreenStart } from '../trafficSignalMotion.js';
import { PATHS, APPROACHES, ZEBRAS, CORNERS, EDGE_ZEBRA, VEHICLE_TYPES, poseAt } from './layout.js';

const LOOK_AHEAD = 150;
const LOOK_STEP = 4;
const MAX_DECEL = 120;
const TURN_SPEED = 28;
const AXIS_OTHER = { NS: 'EW', EW: 'NS' };
const EDGE_AXIS = ['NS', 'EW', 'NS', 'EW'];
const VEHICLE_KEYS = Object.keys(VEHICLE_TYPES);

function makeRandom(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function axisStage(time, axis, schedule) {
  const state = signalStateAt(time, schedule);
  if (state.axis !== axis) return 'red';
  return state.stage;
}

export function createTrafficEngine({ schedule, seed = 7 } = {}) {
  const random = makeRandom(seed);
  const engine = {
    time: 0,
    schedule,
    vehicles: [],
    peds: [],
    demand: { N: 0.2, S: 0.2, W: 0.2, E: 0.2 },
    stats: { spawned: 0, exited: 0, redRuns: 0, stopped: 0, moving: 0, avgSpeed: 0 },
    zebraPeds: { N: [], S: [], W: [], E: [] },
    nextId: 1,
  };
  const spawnCredit = { N: 0.5, S: 0.5, W: 0.5, E: 0.5 };

  function pick(list) { return list[Math.floor(random() * list.length)]; }

  function pickType() {
    let roll = random();
    for (const key of VEHICLE_KEYS) {
      roll -= VEHICLE_TYPES[key].share;
      if (roll <= 0) return VEHICLE_TYPES[key];
    }
    return VEHICLE_TYPES.hatch;
  }

  function laneClear(approach, lane, need) {
    for (const v of engine.vehicles) {
      if (v.path.approach === approach && v.path.lane === lane && v.s - v.type.L / 2 < need) return false;
    }
    return true;
  }

  function addVehicle(approachKey, preferLeft = false, startS = null, speed = null) {
    const type = pickType();
    const lane = random() < 0.42 ? 1 : 0;
    // A bus is too long for the tight junction corner, so it only goes straight.
    const turnLeft = lane === 1 && type.key !== 'bus' && (preferLeft || random() < 0.62);
    const path = PATHS[`${approachKey}${lane}${turnLeft ? 'left' : 'straight'}`];
    const v0 = type.v0[0] + random() * (type.v0[1] - type.v0[0]);
    const s = startS === null ? type.L / 2 : startS;
    const clearUntil = s + type.L / 2 + type.s0 + type.T * v0 + 12;
    if (!laneClear(approachKey, lane, clearUntil)) return null;
    const vehicle = {
      id: engine.nextId, type, path, s, v: speed === null ? v0 * 0.85 : speed, v0, acc: 0,
      L: type.L, W: type.W, braking: false, colorSeed: random(), x: 0, z: 0, theta: 0,
      committed: false, redChecked: false, stoppedFor: 0,
    };
    engine.nextId += 1;
    const pose = poseAt(path, s);
    vehicle.x = pose.x; vehicle.z = pose.z; vehicle.theta = pose.theta;
    engine.vehicles.push(vehicle);
    engine.stats.spawned += 1;
    return vehicle;
  }

  function spawn(dt) {
    for (const key of Object.keys(APPROACHES)) {
      spawnCredit[key] = Math.min(2, spawnCredit[key] + engine.demand[key] * dt);
      if (spawnCredit[key] >= 1 && addVehicle(key)) spawnCredit[key] -= 1;
    }
  }

  function updatePose(v) {
    const pose = poseAt(v.path, v.s);
    v.x = pose.x; v.z = pose.z; v.theta = pose.theta;
  }

  function leaderFor(f, others) {
    const frontS = f.s + f.L / 2;
    let best = null;
    const fInBoxExit = frontS - f.L > f.path.box.sOut;
    for (let t = 0; t <= LOOK_AHEAD; t += LOOK_STEP) {
      const sp = frontS + t;
      if (sp > f.path.length) break;
      const p = poseAt(f.path, sp);
      for (const o of others) {
        if (o === f) continue;
        const dx = p.x - o.x;
        const dz = p.z - o.z;
        if (dx > 90 || dx < -90 || dz > 90 || dz < -90) continue;
        const cos = Math.cos(o.theta);
        const sin = Math.sin(o.theta);
        const lx = dx * cos + dz * sin;
        const lz = -dx * sin + dz * cos;
        if (Math.abs(lx) > o.L / 2 + 1.5 || Math.abs(lz) > (o.W + f.W) / 2 - 1) continue;
        const dot = Math.cos(p.theta - o.theta);
        if (dot < -0.5) continue;
        if (o.path.axis !== f.path.axis) {
          const otherOnExit = (o.s - o.L / 2) > o.path.box.sOut - 6;
          // Cross traffic is kept apart by the signal and the box rule. As a safety net the younger vehicle yields.
          if (!otherOnExit && !fInBoxExit && !(o.id < f.id)) continue;
        }
        const gap = Math.max(0, t - 2);
        if (!best || gap < best.gap) best = { gap, v: Math.max(0, o.v * dot), other: o };
        break;
      }
      if (best) break;
    }
    return best;
  }

  function idm(f, v0e, gap, leaderV) {
    const { a, b, T, s0 } = f.type;
    const dv = f.v - leaderV;
    const star = s0 + Math.max(0, f.v * T + (f.v * dv) / (2 * Math.sqrt(a * b)));
    const g = Math.max(gap, 0.5);
    return a * (1 - Math.pow(f.v / Math.max(v0e, 1), 4) - (star / g) * (star / g));
  }

  function computeBoxAxes() {
    const counts = { NS: 0, EW: 0 };
    for (const v of engine.vehicles) {
      // A vehicle that has passed its stop line is committed to the junction until its rear clears the box.
      const front = v.s + v.L / 2;
      const rear = v.s - v.L / 2;
      if (front > v.path.stopS && rear < v.path.box.sOut) counts[v.path.axis] += 1;
    }
    return counts;
  }

  // A pedestrian blocks a vehicle when they are in its lane or walking towards it.
  function pedBlocks(zebra) {
    const list = engine.zebraPeds[zebra.id];
    for (let i = 0; i < list.length; i += 1) {
      const d = list[i].c - zebra.cross;
      if (Math.abs(d) < 24 || (d * list[i].dir < 0 && Math.abs(d) < 70)) return true;
    }
    return false;
  }

  function stepVehicles(dt) {
    const boxAxes = computeBoxAxes();
    const stage = signalStateAt(engine.time, engine.schedule);
    const accs = new Array(engine.vehicles.length);
    for (let i = 0; i < engine.vehicles.length; i += 1) {
      const f = engine.vehicles[i];
      const frontS = f.s + f.L / 2;
      let v0e = f.v0;
      if (f.path.move === 'left') {
        const zone = f.path.box.sIn - 6;
        if (frontS < f.path.box.sOut) {
          const d = Math.max(0, zone - frontS);
          v0e = Math.min(v0e, Math.sqrt(TURN_SPEED * TURN_SPEED + 2 * 38 * d));
        }
      }
      let acc = idm(f, v0e, 9999, 0);
      const lead = leaderFor(f, engine.vehicles);
      if (lead) acc = Math.min(acc, idm(f, v0e, lead.gap, lead.v));

      // Stop line.
      const toLine = f.path.stopS - frontS;
      if (toLine > -2) {
        const axis = f.path.axis;
        const green = stage.axis === axis && stage.stage === 'green';
        const yellow = stage.axis === axis && stage.stage === 'yellow';
        const stopDistance = (f.v * f.v) / (2 * f.type.b);
        let mustStop = !green;
        if (yellow && stopDistance > toLine - 1) mustStop = false;
        if (!yellow && !green && toLine < 2 && f.v > 20) mustStop = false;
        if (boxAxes[AXIS_OTHER[axis]] > 0 && toLine > 0) mustStop = true;
        if (mustStop && toLine > -1) {
          acc = Math.min(acc, idm(f, v0e, Math.max(0.5, toLine + f.type.s0 - 1.5), 0));
        }
      }

      // Pedestrian crossings.
      for (const z of f.path.zebras) {
        if (pedBlocks(z) && frontS < z.sIn + 1) {
          const gap = z.sIn - 3 - frontS;
          if (gap > -4) acc = Math.min(acc, idm(f, v0e, Math.max(0.5, gap + f.type.s0 - 1.5), 0));
        }
      }
      accs[i] = Math.max(-MAX_DECEL, acc);
    }
    for (let i = 0; i < engine.vehicles.length; i += 1) {
      const v = engine.vehicles[i];
      const before = v.s + v.L / 2;
      v.acc = accs[i];
      v.v = Math.max(0, v.v + v.acc * dt);
      if (v.v > v.v0 * 1.05) v.v = v.v0 * 1.05;
      v.s += v.v * dt;
      v.braking = v.acc < -8 || (v.v < 2 && before < v.path.stopS + 40);
      const after = v.s + v.L / 2;
      if (!v.redChecked && before < v.path.stopS && after >= v.path.stopS) {
        v.redChecked = true;
        const st = signalStateAt(engine.time, engine.schedule);
        if (!(st.axis === v.path.axis && st.stage !== 'red')) engine.stats.redRuns += 1;
      }
      if (v.v < 1.5) v.stoppedFor += dt; else v.stoppedFor = 0;
      updatePose(v);
    }
    const before = engine.vehicles.length;
    engine.vehicles = engine.vehicles.filter(function alive(v) { return v.s - v.L / 2 < v.path.length; });
    engine.stats.exited += before - engine.vehicles.length;
  }

  // Pedestrians.
  function edgePoints(edge) {
    const a = CORNERS[edge];
    const b = CORNERS[(edge + 1) % 4];
    return { a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]) };
  }

  function pedWaitSpot(corner, jitter) {
    const c = CORNERS[corner];
    const ox = c[0] < 0 ? -1 : 1;
    const oz = c[1] < 0 ? -1 : 1;
    return [c[0] + ox * (5 + jitter[0] * 14), c[1] + oz * (5 + jitter[1] * 14)];
  }

  function setPedCount(count) {
    while (engine.peds.length < count) {
      const corner = Math.floor(random() * 4);
      const jitter = [random(), random()];
      const spot = pedWaitSpot(corner, jitter);
      engine.peds.push({
        id: engine.peds.length, corner, state: 'wait', timer: random() * 14, edge: 0, from: corner, t: 0,
        speed: 17 + random() * 7, lateral: (random() - 0.5) * 10, jitter, x: spot[0], z: spot[1], theta: 0,
        walking: false, tone: random(), phase: random() * 6,
      });
    }
    if (engine.peds.length > count) engine.peds.length = count;
  }

  function vehicleNearZebra(zebraId) {
    for (const v of engine.vehicles) {
      for (const z of v.path.zebras) {
        if (z.id !== zebraId) continue;
        const front = v.s + v.L / 2;
        const reach = Math.max(3, v.v * 1.1);
        if (front + reach > z.sIn && v.s - v.L / 2 < z.sOut) return true;
      }
    }
    return false;
  }

  function stepPeds(dt) {
    const zebraPeds = { N: [], S: [], W: [], E: [] };
    for (const p of engine.peds) {
      if (p.state === 'wait') {
        p.timer -= dt;
        p.walking = false;
        if (p.timer <= 0) {
          const forward = random() < 0.5;
          const edge = forward ? p.corner : (p.corner + 3) % 4;
          const axis = EDGE_AXIS[edge];
          const info = edgePoints(edge);
          const walkTime = info.length / p.speed;
          const red = axisStage(engine.time, axis, engine.schedule) === 'red';
          const untilGreen = nextGreenStart(engine.time, axis, engine.schedule) - engine.time;
          if (red && untilGreen >= walkTime * 0.8 && !vehicleNearZebra(EDGE_ZEBRA[edge])) {
            p.state = 'walk';
            p.edge = edge;
            p.from = p.corner;
            p.t = 0;
            p.forward = forward;
          } else {
            p.timer = 0.4 + random() * 0.8;
          }
        }
      } else {
        const info = edgePoints(p.edge);
        p.t += (p.speed * dt) / info.length;
        p.walking = true;
        const t = p.forward ? p.t : 1 - p.t;
        const ax = info.b[0] - info.a[0];
        const az = info.b[1] - info.a[1];
        const nx = -az / info.length;
        const nz = ax / info.length;
        p.x = info.a[0] + ax * t + nx * p.lateral;
        p.z = info.a[1] + az * t + nz * p.lateral;
        const dirSign = p.forward ? 1 : -1;
        p.theta = Math.atan2(az * dirSign, ax * dirSign);
        const zebra = ZEBRAS[EDGE_ZEBRA[p.edge]];
        if (p.x > zebra.road.x0 - 7 && p.x < zebra.road.x1 + 7 && p.z > zebra.road.z0 - 7 && p.z < zebra.road.z1 + 7) {
          const alongX = zebra.id === 'N' || zebra.id === 'S';
          zebraPeds[zebra.id].push({ c: alongX ? p.x : p.z, dir: Math.sign(alongX ? Math.cos(p.theta) : Math.sin(p.theta)) || 1 });
        }
        if (p.t >= 1) {
          p.corner = p.forward ? (p.edge + 1) % 4 : p.edge;
          p.state = 'wait';
          p.walking = false;
          p.timer = 5 + random() * 16;
          const spot = pedWaitSpot(p.corner, p.jitter);
          p.x = spot[0]; p.z = spot[1];
        }
      }
    }
    engine.zebraPeds = zebraPeds;
  }

  function updateStats() {
    let stopped = 0;
    let sum = 0;
    for (const v of engine.vehicles) {
      if (v.v < 3) stopped += 1;
      sum += v.v;
    }
    engine.stats.stopped = stopped;
    engine.stats.moving = engine.vehicles.length - stopped;
    engine.stats.avgSpeed = engine.vehicles.length ? sum / engine.vehicles.length : 0;
  }

  engine.step = function step(dtSim) {
    let remaining = dtSim;
    while (remaining > 1e-6) {
      const dt = Math.min(0.1, remaining);
      remaining -= dt;
      spawn(dt);
      stepVehicles(dt);
      stepPeds(dt);
      engine.time += dt;
    }
    updateStats();
  };

  engine.setSchedule = function setSchedule(next) { engine.schedule = next; };
  engine.setDemand = function setDemand(next) { Object.assign(engine.demand, next); };
  engine.setPedestrians = setPedCount;
  engine.signal = function signal() { return signalStateAt(engine.time, engine.schedule); };
  engine.warmUp = function warmUp(seconds) {
    for (let t = 0; t < seconds; t += 0.5) engine.step(0.5);
  };
  engine.pick = pick;
  return engine;
}
