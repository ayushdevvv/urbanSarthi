// Road layout for the 3D intersection.
// The footprint is the same four way junction as the original 2D scene:
// a 194 wide east west road and a 188 wide north south road, centred on the origin.
// World axes: x points east, z points south, y points up. One unit equals one old SVG pixel.

export const ROAD = { vHalf: 94, hHalf: 97, vArm: 650, hArm: 900 };

// Each approach is named after the side the traffic comes from.
// Traffic keeps to the left (India), so a driver turns left across no opposing lane.
export const APPROACHES = {
  N: { key: 'N', axis: 'NS', vertical: true, dir: [0, 1], lanes: [23.5, 70.5], startAlong: -ROAD.vArm, endAlong: ROAD.vArm, stopAlong: -124 },
  S: { key: 'S', axis: 'NS', vertical: true, dir: [0, -1], lanes: [-23.5, -70.5], startAlong: ROAD.vArm, endAlong: -ROAD.vArm, stopAlong: 124 },
  W: { key: 'W', axis: 'EW', vertical: false, dir: [1, 0], lanes: [-24.25, -72.75], startAlong: -ROAD.hArm, endAlong: ROAD.hArm, stopAlong: -123 },
  E: { key: 'E', axis: 'EW', vertical: false, dir: [-1, 0], lanes: [24.25, 72.75], startAlong: ROAD.hArm, endAlong: -ROAD.hArm, stopAlong: 123 },
};

// Which approach carries the traffic after a left turn.
export const LEFT_EXIT = { N: 'W', W: 'S', S: 'E', E: 'N' };

// Zebra crossings. Each one crosses one arm of the junction.
// span is the part that sits on the roadway, rect is the painted area.
export const ZEBRAS = {
  N: { id: 'N', axis: 'NS', rect: { x0: -105, x1: 105, z0: -115, z1: -97 }, road: { x0: -94, x1: 94, z0: -115, z1: -97 } },
  S: { id: 'S', axis: 'NS', rect: { x0: -105, x1: 105, z0: 97, z1: 115 }, road: { x0: -94, x1: 94, z0: 97, z1: 115 } },
  W: { id: 'W', axis: 'EW', rect: { x0: -114, x1: -96, z0: -106, z1: 106 }, road: { x0: -114, x1: -96, z0: -97, z1: 97 } },
  E: { id: 'E', axis: 'EW', rect: { x0: 96, x1: 114, z0: -106, z1: 106 }, road: { x0: 96, x1: 114, z0: -97, z1: 97 } },
};

export const BOX = { x0: -ROAD.vHalf, x1: ROAD.vHalf, z0: -ROAD.hHalf, z1: ROAD.hHalf };

// Pedestrian corners, clockwise from north west. Edge i joins corner i to corner i + 1.
export const CORNERS = [[-105, -106], [105, -106], [105, 106], [-105, 106]];
export const EDGE_ZEBRA = ['N', 'E', 'S', 'W'];

export const VEHICLE_TYPES = {
  hatch: { key: 'hatch', L: 40, W: 18, wheelbase: 24, share: 0.32, v0: [54, 66], a: 40, b: 55, T: 0.9, s0: 7 },
  sedan: { key: 'sedan', L: 46, W: 19, wheelbase: 28, share: 0.26, v0: [56, 68], a: 40, b: 55, T: 0.9, s0: 7 },
  suv: { key: 'suv', L: 48, W: 20, wheelbase: 29, share: 0.22, v0: [54, 64], a: 36, b: 55, T: 1.0, s0: 8 },
  auto: { key: 'auto', L: 30, W: 15, wheelbase: 19, share: 0.14, v0: [40, 50], a: 30, b: 50, T: 0.8, s0: 6 },
  bus: { key: 'bus', L: 104, W: 23, wheelbase: 62, share: 0.06, v0: [40, 48], a: 20, b: 38, T: 1.2, s0: 10 },
};

const STEP = 6;

function pushLine(points, from, to) {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const length = Math.hypot(dx, dz);
  const count = Math.max(1, Math.ceil(length / STEP));
  for (let i = 1; i <= count; i += 1) {
    points.push([from[0] + (dx * i) / count, from[1] + (dz * i) / count]);
  }
}

function pushCurve(points, p0, c, p2) {
  const count = 18;
  for (let i = 1; i <= count; i += 1) {
    const t = i / count;
    const u = 1 - t;
    points.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p2[1]]);
  }
}

function lanePoint(approach, lane, along) {
  return approach.vertical ? [lane, along] : [along, lane];
}

function inside(rect, x, z) {
  return x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1;
}

function finishPath(id, approach, laneIndex, move, raw) {
  const pts = [];
  let s = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (i > 0) s += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
    pts.push({ x: raw[i][0], z: raw[i][1], s, theta: 0 });
  }
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    pts[i].theta = Math.atan2(b.z - a.z, b.x - a.x);
  }
  const path = {
    id, approach: approach.key, axis: approach.axis, lane: laneIndex, move, pts, length: s,
    stopS: Math.abs(approach.stopAlong - approach.startAlong), box: null, zebras: [],
  };
  let boxIn = -1;
  let boxOut = -1;
  const zebraSpan = {};
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    if (inside(BOX, p.x, p.z)) { if (boxIn < 0) boxIn = p.s; boxOut = p.s; }
    for (const key of Object.keys(ZEBRAS)) {
      if (inside(ZEBRAS[key].road, p.x, p.z)) {
        if (!zebraSpan[key]) zebraSpan[key] = { id: key, sIn: p.s, sOut: p.s, cross: key === 'N' || key === 'S' ? p.x : p.z };
        zebraSpan[key].sOut = p.s;
      }
    }
  }
  path.box = { sIn: boxIn, sOut: boxOut };
  path.zebras = Object.values(zebraSpan).sort((a, b) => a.sIn - b.sIn);
  return path;
}

export function buildPaths() {
  const paths = {};
  for (const approach of Object.values(APPROACHES)) {
    for (let laneIndex = 0; laneIndex < 2; laneIndex += 1) {
      const lane = approach.lanes[laneIndex];
      const start = lanePoint(approach, lane, approach.startAlong);
      const end = lanePoint(approach, lane, approach.endAlong);
      const raw = [start];
      pushLine(raw, start, end);
      const id = `${approach.key}${laneIndex}straight`;
      paths[id] = finishPath(id, approach, laneIndex, 'straight', raw);
    }
    // Left turn leaves from the kerb side lane.
    const exit = APPROACHES[LEFT_EXIT[approach.key]];
    const cx = approach.vertical ? approach.lanes[1] : exit.lanes[1];
    const cz = approach.vertical ? exit.lanes[1] : approach.lanes[1];
    const radius = 24;
    const p0 = [cx - approach.dir[0] * radius, cz - approach.dir[1] * radius];
    const p2 = [cx + exit.dir[0] * radius, cz + exit.dir[1] * radius];
    const start = lanePoint(approach, approach.lanes[1], approach.startAlong);
    const finish = lanePoint(exit, exit.lanes[1], exit.endAlong);
    const raw = [start];
    pushLine(raw, start, p0);
    pushCurve(raw, p0, [cx, cz], p2);
    pushLine(raw, p2, finish);
    const id = `${approach.key}1left`;
    paths[id] = finishPath(id, approach, 1, 'left', raw);
  }
  return paths;
}

export const PATHS = buildPaths();

export function poseAt(path, s) {
  const pts = path.pts;
  if (s <= 0) return { x: pts[0].x, z: pts[0].z, theta: pts[0].theta };
  const last = pts[pts.length - 1];
  if (s >= last.s) return { x: last.x, z: last.z, theta: last.theta };
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].s <= s) lo = mid; else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const t = (s - a.s) / Math.max(1e-6, b.s - a.s);
  let dTheta = b.theta - a.theta;
  while (dTheta > Math.PI) dTheta -= Math.PI * 2;
  while (dTheta < -Math.PI) dTheta += Math.PI * 2;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, theta: a.theta + dTheta * t };
}
