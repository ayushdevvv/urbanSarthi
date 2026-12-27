import { memo, useMemo } from 'react';
import { gridRoad } from '../../services/gridRoads.js';

// These are five-minute averages per road, so even 2 waiting vehicles means a queue at every red light.
const queueLevel = (queue) => (queue < 0.8 ? 'Free' : queue < 2 ? 'Moderate' : 'Heavy');
const COLORS = { Free: '#7fb79a', Moderate: '#e0a92e', Heavy: '#c8452f' };
const S = 60, PAD = 26;
const X = (x) => PAD + x * S, Y = (y) => PAD + (5 - y) * S;

/** Plan view of the sample grid. Each road has two lines, one per direction, thicker and redder as the queue grows. */
export default memo(function GridMap({ roads, frame, label }) {
  const lines = useMemo(() => roads.map((id) => {
    const road = gridRoad(id), dx = Math.sign(road.to[0] - road.from[0]), dy = Math.sign(road.to[1] - road.from[1]);
    // Traffic keeps left in India, so each direction is drawn on its left-hand side.
    const ox = -dy * 5, oy = -dx * 5;
    return { id, road, x1: X(road.from[0]) + dx * 11 + ox, y1: Y(road.from[1]) - dy * 11 + oy, x2: X(road.to[0]) - dx * 11 + ox, y2: Y(road.to[1]) + dy * 11 + oy };
  }), [roads]);
  const total = Math.round(frame.roads.reduce((sum, [queue]) => sum + queue, 0));
  return <svg className="us-grid-map" viewBox={`0 0 ${PAD * 2 + S * 5} ${PAD * 2 + S * 5}`} role="img" aria-label={`${label}: ${total} vehicles waiting at minute ${frame.minute}`}>
    {lines.map((line, index) => {
      const [queue, vehicles] = frame.roads[index], level = queueLevel(queue);
      return <line key={line.id} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} stroke={COLORS[level]} strokeWidth={level === 'Free' ? 3 : level === 'Moderate' ? 5.5 : 8} strokeLinecap="round"><title>{`${line.road.name}, ${line.road.direction}: on average ${queue} waiting of ${vehicles} vehicles`}</title></line>;
    })}
    {[1, 2, 3, 4].flatMap((x) => [1, 2, 3, 4].map((y) => <rect key={`${x}${y}`} x={X(x) - 10} y={Y(y) - 10} width="20" height="20" rx="5" className="us-grid-node"/>))}
    {['A', 'B', 'C', 'D'].map((letter, i) => <text key={letter} x={X(i + 1)} y={13} textAnchor="middle">{letter}</text>)}
    {[1, 2, 3, 4].map((n) => <text key={n} x={9} y={Y(n) + 4} textAnchor="middle">{n}</text>)}
  </svg>;
});
