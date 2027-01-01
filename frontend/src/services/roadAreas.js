// The two roads someone marks on a photo or a video frame, and the vehicles counted on each.
// Corners are stored as fractions of the picture (0 to 1), so they fit any size of it.
export const ROADS = [
  { id: 'north_south', movement: 'north_south_through', label: 'North–south road', color: '#2fae7a' },
  { id: 'east_west', movement: 'east_west_through', label: 'East–west road', color: '#f0a92b' },
];
const VEHICLES = ['car', 'bus', 'motorbike', 'bicycle', 'truck'];
export const MAX_AREAS = 6;
export const roadOf = (area) => ROADS.find((road) => road.id === area.road);

/** A new box for one road. The two roads start side by side so that they never overlap by accident. */
export function newArea(road, areas) {
  const step = areas.filter((area) => area.road === road).length * 0.06;
  const left = (road === 'north_south' ? 0.08 : 0.56) + step / 2, top = 0.28 + step;
  return { key: `${road}-${Date.now()}-${areas.length}`, road, corners: [[left, top], [left + 0.34, top], [left + 0.34, top + 0.4], [left, top + 0.4]] };
}
export const keepInside = (value) => Math.min(1, Math.max(0, value));
/** Move a whole area without letting any corner leave the picture. */
export function moveArea(corners, dx, dy) {
  const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
  const x = Math.min(1 - Math.max(...xs), Math.max(-Math.min(...xs), dx)), y = Math.min(1 - Math.max(...ys), Math.max(-Math.min(...ys), dy));
  return corners.map(([a, b]) => [a + x, b + y]);
}
export const bothRoadsMarked = (areas) => ROADS.every((road) => areas.some((area) => area.road === road.id));

export function isInside(x, y, corners) {
  let inside = false;
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
    const [xi, yi] = corners[i], [xj, yj] = corners[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The size the detector's boxes refer to. Older servers only send the original size; they shrink pictures to 1600 pixels. */
function boxSize(result) {
  if (result.analysed_size) return result.analysed_size;
  const { width = 1, height = 1 } = result.image_size || {};
  const scale = Math.min(1, 1600 / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Count the vehicles whose middle is inside a marked road. Each vehicle belongs to one road only. */
export function countByRoad(result, areas) {
  const { width, height } = boxSize(result);
  const demand = {};
  ROADS.filter((road) => areas.some((area) => area.road === road.id)).forEach((road) => { demand[road.movement] = { name: road.label, count: 0, counts: Object.fromEntries(VEHICLES.map((name) => [name, 0])) }; });
  (result.detections || []).forEach(({ vehicle_type: type, box }) => {
    if (!type || !box) return;
    const x = (box[0] + box[2]) / 2 / width, y = (box[1] + box[3]) / 2 / height;
    const area = areas.find((item) => isInside(x, y, item.corners));
    if (!area) return;
    const road = demand[roadOf(area).movement];
    road.count += 1; road.counts[type] = (road.counts[type] || 0) + 1;
  });
  return demand;
}
/** From several frames of one video, the busiest moment of each road. */
export function busiestByRoad(frames) {
  return frames.reduce((best, demand) => {
    Object.entries(demand).forEach(([movement, road]) => { if (!best[movement] || road.count > best[movement].count) best[movement] = road; });
    return best;
  }, {});
}
/** The same areas in the form the video endpoint reads. */
export const areasForServer = (areas) => areas.map((area, index) => {
  const road = roadOf(area);
  const first = areas.findIndex((item) => item.road === area.road) === index;
  return { id: first ? road.movement : `${road.movement}_${index + 1}`, movement: road.movement, name: road.label, polygon: area.corners.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]) };
});

/** One still picture from a video, for marking the roads on. */
export async function stillFrom(file) {
  const video = document.createElement('video'), url = URL.createObjectURL(file);
  video.muted = true; video.playsInline = true; video.preload = 'auto'; video.src = url;
  const until = (event) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 8000);
    video.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
    video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('decode')); }, { once: true });
  });
  try {
    if (video.readyState < 2) await until('loadeddata');
    if (Number.isFinite(video.duration) && video.duration > 0.5) { const moved = until('seeked'); video.currentTime = video.duration / 2; await moved; }
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); }
}
