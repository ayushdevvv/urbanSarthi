import assert from 'node:assert/strict';
import { buildSignalSchedule, signalStateAt, getVehicleProgress } from './src/services/trafficSignalMotion.js';

const plan = {
  name: 'North priority',
  phases: [
    { name: 'North South', movement: 'north_south', green_seconds: 10, yellow_seconds: 3, all_red_seconds: 1 },
    { name: 'East West', movement: 'east_west', green_seconds: 10, yellow_seconds: 3, all_red_seconds: 1 },
  ],
};
const schedule = buildSignalSchedule(plan);
assert.equal(schedule.cycle, 28, 'The simulator should use the actual sum of applied phase timings.');
assert.deepEqual(signalStateAt(4, schedule), { axis: 'NS', stage: 'green', secondsRemaining: 6 });
assert.equal(signalStateAt(11, schedule).stage, 'yellow');
assert.equal(signalStateAt(13, schedule).stage, 'red');
assert.equal(signalStateAt(16, schedule).axis, 'EW');

const waitingCar = getVehicleProgress({ now: 20, spawnAt: 0, stopDistance: 180, routeLength: 580, speed: 15, axis: 'NS', schedule });
assert(waitingCar && waitingCar.waiting && waitingCar.distance === 180, 'A vehicle must queue exactly at the stop line while its movement is red.');
const crossingCar = getVehicleProgress({ now: 29, spawnAt: 0, stopDistance: 180, routeLength: 580, speed: 15, axis: 'NS', schedule });
assert(crossingCar && !crossingCar.waiting && crossingCar.distance > 180, 'A queued vehicle must cross the stop line after its green phase begins.');
const exitedCar = getVehicleProgress({ now: 60, spawnAt: 0, stopDistance: 180, routeLength: 580, speed: 15, axis: 'NS', schedule });
assert.equal(exitedCar, null, 'Vehicles should leave the scene after completing the road crossing.');

const alternatePlan = { phases: [
  { name: 'North South', movement: 'north_south', green_seconds: 5, yellow_seconds: 3, all_red_seconds: 1 },
  { name: 'East West', movement: 'east_west', green_seconds: 25, yellow_seconds: 3, all_red_seconds: 1 },
] };
const alternateSchedule = buildSignalSchedule(alternatePlan);
assert.notEqual(signalStateAt(12, schedule).axis, signalStateAt(12, alternateSchedule).axis, 'Changing the applied signal plan must change the active movement at the same simulation time.');
console.log('✓ Vehicles queue at red, move on green, clear the intersection, and follow applied Digital Twin phase timings.');
