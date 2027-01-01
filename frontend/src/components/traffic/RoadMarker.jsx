import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { MAX_AREAS, ROADS, bothRoadsMarked, keepInside, moveArea, newArea, roadOf } from '../../services/roadAreas.js';
import './road-marker.css';

const STEPS = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] };

/** Lets someone show which part of the picture is which road, by dragging boxes and their corners. */
export default function RoadMarker({ picture, areas, onChange, disabled }) {
  const svg = useRef(null);
  const drag = useRef(null);
  const [size, setSize] = useState({ width: 16, height: 9 });
  const [shown, setShown] = useState(600);           // width on screen, so that corners stay finger-sized
  useEffect(() => {
    if (!svg.current) return undefined;
    const watch = new ResizeObserver(([entry]) => setShown(Math.max(200, entry.contentRect.width)));
    watch.observe(svg.current);
    // A finger on a box moves the box; a finger anywhere else on the picture still scrolls the page.
    const picture = svg.current;
    const hold = (event) => { if (event.target.closest('.rm-corner,.rm-area')) event.preventDefault(); };
    picture.addEventListener('touchstart', hold, { passive: false });
    return () => { watch.disconnect(); picture.removeEventListener('touchstart', hold); };
  }, []);

  const W = 1000, H = (1000 * size.height) / size.width, px = W / shown;
  const at = (event) => { const box = svg.current.getBoundingClientRect(); return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height]; };
  const change = (key, corners) => onChange(areas.map((area) => (area.key === key ? { ...area, corners } : area)));
  function start(event, area, corner) {
    if (disabled) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { key: area.key, corner, from: at(event), corners: area.corners };
  }
  function move(event) {
    const held = drag.current;
    if (!held) return;
    const [x, y] = at(event);
    change(held.key, held.corner == null ? moveArea(held.corners, x - held.from[0], y - held.from[1]) : held.corners.map((point, i) => (i === held.corner ? [keepInside(x), keepInside(y)] : point)));
  }
  const stop = () => { drag.current = null; };
  function nudge(event, area, corner) {
    const step = STEPS[event.key];
    if (!step || disabled) return;
    event.preventDefault();
    change(area.key, area.corners.map((point, i) => (i === corner ? [keepInside(point[0] + step[0]), keepInside(point[1] + step[1])] : point)));
  }

  const marked = bothRoadsMarked(areas);
  return <section className="rm" aria-label="Mark the two roads">
    <div className="rm-head"><h4>Which road is which?</h4><p>Add a box for each road, then drag its corners over that road. The signal plan can then give the busier road more green time.</p></div>
    <div className="rm-add">{ROADS.map((road) => <button key={road.id} type="button" disabled={disabled || areas.length >= MAX_AREAS} onClick={() => onChange([...areas, newArea(road.id, areas)])}><i style={{ background: road.color }}/><Plus size={15}/> <span>{road.label}</span></button>)}</div>
    <div className="rm-picture">
      <img src={picture} alt="The picture to mark the roads on" draggable="false" onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth || 16, height: event.currentTarget.naturalHeight || 9 })}/>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}>
        {areas.map((area) => {
          const road = roadOf(area), points = area.corners.map(([x, y]) => [x * W, y * H]);
          const centre = [0, 1].map((axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
          return <g key={area.key}>
            <polygon className="rm-area" points={points.map((point) => point.join(',')).join(' ')} fill={road.color} stroke={road.color} strokeWidth={3 * px} onPointerDown={(event) => start(event, area, null)}/>
            <text x={centre[0]} y={centre[1]} fontSize={13 * px} strokeWidth={4 * px}>{road.label}</text>
            {points.map(([x, y], i) => <g key={i} className="rm-corner" tabIndex={disabled ? -1 : 0} role="button" aria-label={`Corner ${i + 1} of the ${road.label}. Use the arrow keys to move it.`} onPointerDown={(event) => start(event, area, i)} onKeyDown={(event) => nudge(event, area, i)}>
              <circle cx={x} cy={y} r={22 * px} fill="transparent"/><circle className="rm-dot" cx={x} cy={y} r={8 * px} stroke={road.color} strokeWidth={3 * px}/></g>)}
          </g>;
        })}
      </svg>
    </div>
    {areas.length > 0 && <ul className="rm-list">{areas.map((area) => <li key={area.key}><i style={{ background: roadOf(area).color }}/><span>{roadOf(area).label}</span><button type="button" disabled={disabled} aria-label={`Remove ${roadOf(area).label}`} onClick={() => onChange(areas.filter((item) => item.key !== area.key))}><X size={15}/></button></li>)}</ul>}
    <p className={`rm-status ${marked ? 'is-ready' : ''}`} role="status">{marked ? 'Both roads are marked.' : areas.length ? 'Now mark the other road.' : 'You can skip this. Both roads will then get equal green time.'}</p>
  </section>;
}
