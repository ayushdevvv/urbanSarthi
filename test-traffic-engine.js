import assert from 'node:assert/strict';
import { buildSignalSchedule, signalStateAt } from './src/services/trafficSignalMotion.js';
import { createTrafficEngine } from './src/services/traffic3d/engine.js';

function overlap(a, b) {
  // Separating axis test on two oriented rectangles, shrunk a little so touching bumpers are fine.
  const axes = [[Math.cos(a.theta), Math.sin(a.theta)], [-Math.sin(a.theta), Math.cos(a.theta)], [Math.cos(b.theta), Math.sin(b.theta)], [-Math.sin(b.theta), Math.cos(b.theta)]];
  const corners = (r) => {
    const c = Math.cos(r.theta); const s = Math.sin(r.theta); const hl = r.L / 2 - 1.5; const hw = r.W / 2 - 1;
    return [[hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw]].map(([x, z]) => [r.x + x * c - z * s, r.z + x * s + z * c]);
  };
  const ca = corners(a); const cb = corners(b);
  for (const [ax, az] of axes) {
    const pa = ca.map(([x, z]) => x * ax + z * az); const pb = cb.map(([x, z]) => x * ax + z * az);
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
  }
  return true;
}

for (const demand of [0.12, 0.25, 0.42]) {
  const schedule = buildSignalSchedule(null, 'baseline');
  const engine = createTrafficEngine({ schedule, seed: 11 });
  engine.setDemand({ N: demand, S: demand, W: demand, E: demand });
  engine.setPedestrians(14);
  let collisions = 0;
  let maxQueueSeen = 0;
  let greenMoving = 0;
  for (let i = 0; i < 4800; i += 1) {
    engine.step(0.25);
    const v = engine.vehicles;
    for (let a = 0; a < v.length; a += 1) for (let b = a + 1; b < v.length; b += 1) {
      if (Math.abs(v[a].x - v[b].x) < 120 && Math.abs(v[a].z - v[b].z) < 120 && overlap(v[a], v[b])) collisions += 1;
    }
    maxQueueSeen = Math.max(maxQueueSeen, engine.stats.stopped);
    const st = signalStateAt(engine.time, schedule);
    if (st.stage === 'green' && st.secondsRemaining < 12) greenMoving += engine.stats.moving;
  }
  console.log(`demand ${demand}: spawned ${engine.stats.spawned}, exited ${engine.stats.exited}, on road ${engine.vehicles.length}, redRuns ${engine.stats.redRuns}, collisions ${collisions}, max stopped ${maxQueueSeen}`);
  assert.equal(engine.stats.redRuns, 0, 'No vehicle may cross the stop line on red.');
  assert.equal(collisions, 0, 'Vehicles must never overlap.');
  assert(engine.stats.exited > 50, 'Traffic must flow through the junction.');
}
console.log('traffic engine ok');
