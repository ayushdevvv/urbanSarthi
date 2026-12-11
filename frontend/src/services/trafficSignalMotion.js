function movementAxis(phase, index = 0) {
  const text = `${phase?.movement || ''} ${phase?.name || ''}`.toLowerCase().replace(/[-_]/g, ' ');
  if (/north|south|\bns\b/.test(text)) return 'NS';
  if (/east|west|\bew\b/.test(text)) return 'EW';
  return index % 2 === 0 ? 'NS' : 'EW';
}

export function buildSignalSchedule(signalPlan, scenario = 'baseline') {
  const supplied = Array.isArray(signalPlan?.phases) ? signalPlan.phases : [];
  const phases = supplied.length >= 2 ? supplied : [
    { name: 'North South', movement: 'north_south', green_seconds: scenario === 'signal_priority' ? 24 : 18, yellow_seconds: 3, all_red_seconds: 1 },
    { name: 'East West', movement: 'east_west', green_seconds: scenario === 'signal_priority' ? 9 : 18, yellow_seconds: 3, all_red_seconds: 1 },
  ];
  let cursor = 0;
  const normalized = phases.map((phase, index) => {
    const green = Math.max(1, Number(phase.green_seconds) || 1);
    const yellow = Math.max(0, Number(phase.yellow_seconds) || 0);
    const allRed = Math.max(0, Number(phase.all_red_seconds) || 0);
    const item = {
      axis: movementAxis(phase, index), start: cursor,
      greenEnd: cursor + green, yellowEnd: cursor + green + yellow,
      end: cursor + green + yellow + allRed, green, yellow, allRed,
    };
    cursor = item.end;
    return item;
  });
  return { phases: normalized, cycle: Math.max(cursor, 1) };
}

export function signalStateAt(seconds, schedule) {
  const time = ((Number(seconds) % schedule.cycle) + schedule.cycle) % schedule.cycle;
  const phase = schedule.phases.find((item) => time >= item.start && time < item.end) || schedule.phases[0];
  const stage = time < phase.greenEnd ? 'green' : time < phase.yellowEnd ? 'yellow' : 'red';
  const phaseEnd = stage === 'green' ? phase.greenEnd : stage === 'yellow' ? phase.yellowEnd : phase.end;
  return { axis: phase.axis, stage, secondsRemaining: Math.max(0, Math.ceil(phaseEnd - time)) };
}

export function nextGreenStart(arrival, axis, schedule) {
  const cycleIndex = Math.floor(arrival / schedule.cycle);
  const current = signalStateAt(arrival, schedule);
  if (current.axis === axis && current.stage === 'green') return arrival;
  for (let offset = 0; offset <= 2; offset += 1) {
    const base = (cycleIndex + offset) * schedule.cycle;
    const candidates = schedule.phases.filter((phase) => phase.axis === axis && phase.green > 0);
    for (const phase of candidates) {
      const start = base + phase.start;
      if (start >= arrival - 0.001) return start;
    }
  }
  return Infinity;
}

/** Calculate one vehicle's progress along a straight approach and through the junction.
 * A vehicle waits at its stop line until its movement gets a green phase, then
 * completes the crossing even when the signal changes while it is in the box.
 */
export function getVehicleProgress({ now, spawnAt, stopDistance, routeLength, speed = 15, axis, queueIndex = 0, schedule }) {
  const elapsed = Number(now) - Number(spawnAt);
  if (!Number.isFinite(elapsed) || elapsed < 0) return null;
  const arrivalAt = Number(spawnAt) + Number(stopDistance) / speed;
  const departureAt = nextGreenStart(arrivalAt + queueIndex * 1.9, axis, schedule);
  const waiting = Number(now) < departureAt;
  const distance = waiting
    ? Math.min(Number(stopDistance), elapsed * speed)
    : Number(stopDistance) + (Number(now) - departureAt) * speed;
  if (!Number.isFinite(distance) || distance < 0 || distance > Number(routeLength)) return null;
  return { distance, waiting: waiting && distance >= Number(stopDistance) - 0.01, departureAt, arrivalAt };
}
