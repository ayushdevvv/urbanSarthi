import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Video } from 'lucide-react';
import PageIntro from '../../components/shared/PageIntro.jsx';
import { useApp } from '../../context/AppContext.jsx';
import { readLatestVisionEvidence } from '../../services/visionEvidence.js';
import { formatCo2, formatDateTime, formatNumber } from '../../utils/format.js';

// Grams per km. Fuel use × CO₂ per unit of fuel, with BS-VI limits for NOx and PM. Petrol 2,296 g/L, diesel 2,637 g/L, CNG 2,750 g/kg.
const FACTORS = {
  car: { label: 'Cars', co2: 149, nox: 0.06, pm: 0.005, basis: 'petrol, 6.5 L per 100 km' },
  motorbike: { label: 'Two-wheelers', co2: 57, nox: 0.06, pm: 0.0045, basis: 'petrol, 2.5 L per 100 km' },
  auto: { label: 'Auto-rickshaws', co2: 79, nox: 0.16, pm: 0.0025, basis: 'CNG, 35 km per kg' },
  e_rickshaw: { label: 'E-rickshaws', co2: 0, nox: 0, pm: 0, basis: 'electric, nothing from the vehicle itself' },
  bus: { label: 'Buses', co2: 688, nox: 0.46, pm: 0.01, basis: 'CNG, 25 kg per 100 km' },
  truck: { label: 'Trucks', co2: 791, nox: 0.4, pm: 0.01, basis: 'diesel, 30 L per 100 km' },
  bicycle: { label: 'Bicycles', co2: 0, nox: 0, pm: 0, basis: 'none' },
};
const EXAMPLE = { car: 420, motorbike: 610, auto: 140, e_rickshaw: 90, bus: 22, truck: 18, bicycle: 40 };

export default function CarbonImpactPage() {
  const { notify } = useApp();
  const evidence = useMemo(readLatestVisionEvidence, []);
  const fromVideo = () => Object.fromEntries(Object.keys(FACTORS).map((key) => [key, Number(evidence?.counts?.[key]) || 0]));
  const [counts, setCounts] = useState(() => (evidence?.counts ? fromVideo() : EXAMPLE));
  const [source, setSource] = useState(evidence?.counts ? 'video' : 'example');
  const [distance, setDistance] = useState(1);
  const [shift, setShift] = useState(10);
  const km = Math.min(100, Math.max(0, Number(distance) || 0));
  const rows = Object.entries(FACTORS).map(([key, factor]) => { const vkm = Math.max(0, Number(counts[key]) || 0) * km; return { key, ...factor, count: counts[key], co2g: vkm * factor.co2, noxg: vkm * factor.nox, pmg: vkm * factor.pm }; });
  const total = rows.reduce((sum, row) => ({ co2: sum.co2 + row.co2g, nox: sum.nox + row.noxg, pm: sum.pm + row.pmg }), { co2: 0, nox: 0, pm: 0 });
  const personal = rows.filter((row) => ['car', 'motorbike'].includes(row.key)).reduce((sum, row) => sum + row.co2g, 0);
  const saved = personal * shift / 100, biggest = [...rows].sort((a, b) => b.co2g - a.co2g);
  function download() {
    const lines = [['Vehicle', 'Count', 'CO2 (g)', 'NOx (g)', 'PM (g)', 'Assumption'], ...rows.map((row) => [row.label, row.count, Math.round(row.co2g), row.noxg.toFixed(2), row.pmg.toFixed(3), row.basis]), ['Total', '', Math.round(total.co2), total.nox.toFixed(2), total.pm.toFixed(3), `Road length ${km} km`]];
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([`\ufeff${lines.map((line) => line.map((cell) => `"${cell}"`).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
    link.download = 'road-emissions.csv'; link.click(); window.setTimeout(() => URL.revokeObjectURL(link.href), 1000); notify('Report downloaded.');
  }
  return <div className="us-page">
    <PageIntro title="CO₂ Emissions" description="What the vehicles on a stretch of road put into the air, from a vehicle count." action={<button className="utility" type="button" onClick={download} disabled={!total.co2}><Download size={15}/>Download</button>}/>
    <div className="us-traffic-layout">
      <section className="panel"><div className="panel-head"><h3>Vehicles counted</h3><span className="us-tag">{{ video: 'From your video', example: 'Example numbers', manual: 'Typed in' }[source]}</span></div>
        <div className="us-counts">{rows.map((row) => <label key={row.key}><span>{row.label}</span><input type="number" inputMode="numeric" min="0" max="100000" value={counts[row.key]} onChange={(event) => { setCounts({ ...counts, [row.key]: event.target.value === '' ? '' : Math.min(100000, Math.max(0, Math.floor(Number(event.target.value)))) }); setSource('manual'); }}/></label>)}<label className="is-wide"><span>Length of road (km)</span><input type="number" min="0.1" max="100" step="0.1" value={distance} onChange={(event) => setDistance(event.target.value)}/></label></div>
        <p className="us-pad us-muted">{evidence?.counts ? <>Latest video: {evidence.source_filename || 'saved analysis'}, {formatDateTime(evidence.captured_at)}. {source !== 'video' && <button type="button" className="us-link" onClick={() => { setCounts(fromVideo()); setSource('video'); }}>Use its counts</button>} Our camera model can’t tell autos and e-rickshaws apart yet, so add those yourself.</> : <><Video size={14}/> To use real numbers, count vehicles in a photo or video in <Link to="/authority/traffic-lab">Traffic Lab</Link>.</>}</p>
      </section>
      <section className="panel"><div className="panel-head"><h3>Result</h3></div>
        <div className="us-carbon-total"><b>{formatCo2(total.co2)}</b><span>CO₂</span><p>{formatNumber(total.nox, 1)} g NOₓ and {formatNumber(total.pm, 2)} g exhaust soot (PM)</p></div>
        <div className="us-bars">{biggest.filter((row) => row.co2g > 0).map((row) => <div key={row.key}><span>{row.label}</span><i><em style={{ width: `${row.co2g / biggest[0].co2g * 100}%` }}/></i><b>{Math.round(row.co2g / total.co2 * 100)}%</b></div>)}</div>
        <div className="us-pad us-shift"><label htmlFor="shift">If <b>{shift}%</b> of car and two-wheeler trips moved to metro, walking or cycling</label><input id="shift" className="us-slider" type="range" min="0" max="50" step="5" value={shift} onChange={(event) => setShift(Number(event.target.value))}/><p>this road would put out <b>{formatCo2(saved)} less CO₂</b>{total.co2 > 0 && `, ${Math.round(saved / total.co2 * 100)}% of its total`}.</p></div>
      </section>
    </div>
    <details className="us-about"><summary>What we assumed</summary><ul>{rows.map((row) => <li key={row.key}>{row.label}: {row.co2} g CO₂ per km ({row.basis})</li>)}</ul><p>Real vehicles vary with age, load, speed and maintenance. Dust from tyres, brakes and the road is not included, nor is the power station behind electric vehicles.</p></details>
  </div>;
}
