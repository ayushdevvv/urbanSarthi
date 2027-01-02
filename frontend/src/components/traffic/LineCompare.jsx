import { useEffect, useRef, useState } from 'react';

const H = 220, L = 42, R = 14, T = 14, B = 26;

/** Two lines over an hour with a movable marker. The first series is the reference (dashed). */
export default function LineCompare({ series, minutes, marker = null, unit = 'vehicles waiting', onPick }) {
  // Drawn at the real width, so the labels stay readable on a phone and don't balloon on a laptop.
  const box = useRef(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setW(Math.max(260, Math.round(entry.contentRect.width))));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const top = Math.max(10, ...series.flatMap((item) => item.values));
  const step = [5, 10, 20, 25, 50, 100, 200, 250, 500].find((s) => top / s <= 5) || 1000;
  const max = Math.ceil(top / step) * step;
  const x = (i) => L + i / (minutes.length - 1) * (W - L - R), y = (v) => H - B - v / max * (H - T - B);
  const pick = (event) => { if (!onPick) return; const area = event.currentTarget.getBoundingClientRect(); onPick(Math.max(0, Math.min(minutes.length - 1, Math.round(((event.clientX - area.left) / area.width * W - L) / (W - L - R) * (minutes.length - 1))))); };
  return <figure className="us-lines"><div ref={box}/>
    <figcaption>{series.map((item) => <span key={item.name}><i style={{ background: item.color }} className={item.dashed ? 'is-dashed' : ''}/>{item.name}{marker != null && <b>{item.values[marker]}</b>}</span>)}</figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} onClick={pick} role="img" aria-label={`${series.map((item) => `${item.name}: from ${item.values[0]} to ${item.values.at(-1)}`).join('; ')} ${unit}`}>
      {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="us-lines-grid"/><text x={L - 7} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
      {minutes.map((m, i) => (m % 15 === 0 ? <text key={m} x={x(i)} y={H - 7} textAnchor={i === 0 ? 'start' : i === minutes.length - 1 ? 'end' : 'middle'}>{i === 0 || i === minutes.length - 1 ? `${m} min` : m}</text> : null))}
      {marker != null && <line x1={x(marker)} x2={x(marker)} y1={T} y2={H - B} className="us-lines-marker"/>}
      {series.map((item) => <polyline key={item.name} points={item.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={item.color} strokeWidth={item.dashed ? 2 : 3} strokeDasharray={item.dashed ? '6 5' : undefined} strokeLinejoin="round" strokeLinecap="round"/>)}
      {marker != null && series.map((item) => <circle key={item.name} cx={x(marker)} cy={y(item.values[marker])} r="4.5" fill={item.color} className="us-lines-dot"/>)}
    </svg>
  </figure>;
}
