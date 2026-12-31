import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, Popup, Rectangle, TileLayer, useMap } from 'react-leaflet';
import PageIntro from '../../components/shared/PageIntro.jsx';
import { useApp } from '../../context/AppContext.jsx';
import { api } from '../../services/api/client.js';
import { AQI_BANDS, aqiBand, subIndex } from '../../services/cpcb.js';
import { formatDateTime } from '../../utils/format.js';

const STREET = 0.001, REGION = 0.4;      // about 100 m, and the real grid of the air model (about 40 km)
// A GPS module can send 0,0 or half a position before it has a proper fix. One such point used to stretch the map to Africa.
const inIndia = (lat, lon) => lat > 6 && lat < 38 && lon > 68 && lon < 98;
const bandOf = (pm) => aqiBand(subIndex('PM2.5', pm));

function Fit({ cells, centre, zoom }) {
  const map = useMap();
  const key = cells.map((cell) => cell.id).join();
  useEffect(() => {
    if (cells.length) map.fitBounds(cells.flatMap((cell) => cell.bounds), { padding: [30, 30], maxZoom: 16 });
    else map.setView(centre, zoom);
  }, [map, key, centre[0], centre[1], zoom]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
const box = (lat, lon, size) => [[lat - size / 2, lon - size / 2], [lat + size / 2, lon + size / 2]];

export default function PollutionHeatmapPage() {
  const { city } = useApp();
  const [view, setView] = useState('street');
  const [street, setStreet] = useState(null);
  const [region, setRegion] = useState(null);
  useEffect(() => {
    let alive = true;
    const quick = { timeoutMs: 12000, fallbackGraceMs: 0 };
    Promise.allSettled([api.get('/iot/replay?limit=1000', quick), api.get('/mobile-intelligence/heatmap?hours=168&limit=3000', quick)]).then(([replay, mobile]) => {
      if (!alive) return;
      const bins = new Map();
      ((replay.status === 'fulfilled' && replay.value.readings) || []).forEach((item) => {
        const { latitude, longitude, pm25_ug_m3: pm } = item.reading;
        if (typeof latitude !== 'number' || typeof longitude !== 'number' || pm == null || !inIndia(latitude, longitude)) return;
        const lat = Math.round(latitude / STREET) * STREET, lon = Math.round(longitude / STREET) * STREET, id = `${lat.toFixed(3)},${lon.toFixed(3)}`;
        const bin = bins.get(id) || { id, lat, lon, sum: 0, count: 0, at: item.received_at };
        bin.sum += pm; bin.count += 1; bin.at = item.received_at; bins.set(id, bin);
      });
      const cells = [...bins.values()].map((bin) => ({ id: bin.id, bounds: box(bin.lat, bin.lon, STREET), pm: bin.sum / bin.count, count: bin.count, at: bin.at }));
      ((mobile.status === 'fulfilled' && mobile.value.cells) || []).forEach((cell) => { if (cell.center && cell.pm25_mean_ugm3 != null && inIndia(cell.center.latitude, cell.center.longitude)) cells.push({ id: cell.cell_id, bounds: box(cell.center.latitude, cell.center.longitude, STREET * 2), pm: Number(cell.pm25_mean_ugm3), count: cell.sample_count, at: cell.latest_observation_at }); });
      setStreet(cells);
      if (!cells.length) setView('region');
    });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    let alive = true; setRegion(null);
    const lat0 = Math.round(city.latitude / REGION) * REGION, lon0 = Math.round(city.longitude / REGION) * REGION;
    const grid = Array.from({ length: 35 }, (_, i) => [lat0 + (Math.floor(i / 7) - 2) * REGION, lon0 + (i % 7 - 3) * REGION]);
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15000);
    fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${new URLSearchParams({ latitude: grid.map((p) => p[0].toFixed(2)).join(','), longitude: grid.map((p) => p[1].toFixed(2)).join(','), current: 'pm2_5', timezone: 'Asia/Kolkata' })}`, { signal: controller.signal })
      .then((response) => { if (!response.ok) throw new Error(); return response.json(); })
      .then((data) => { if (alive) setRegion(data.flatMap((row, i) => (row.current?.pm2_5 != null ? [{ id: `r${i}`, bounds: box(grid[i][0], grid[i][1], REGION), pm: row.current.pm2_5, at: `${row.current.time}:00+05:30` }] : []))); })
      .catch(() => { if (alive) setRegion([]); }).finally(() => clearTimeout(timer));
    return () => { alive = false; clearTimeout(timer); controller.abort(); };
  }, [city]);
  const cells = (view === 'street' ? street : region) || [];
  const busy = (view === 'street' ? street : region) === null;
  const centre = useMemo(() => [city.latitude, city.longitude], [city]);
  const dirtiest = cells.length ? cells.reduce((a, b) => (b.pm > a.pm ? b : a)) : null;

  return <div className="us-page">
    <PageIntro title="Pollution Heatmap" description="Fine dust (PM2.5) street by street from our own sensor, and across the region from a satellite-based model."/>
    <div className="us-chips" role="group" aria-label="Which map">{[['street', 'Streets, our sensor'], ['region', `Region around ${city.name}`]].map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>{label}</button>)}</div>
    <section className="panel us-map-panel is-tall">
      <div className="leaflet-map"><MapContainer center={centre} zoom={view === 'street' ? 13 : 8} scrollWheelZoom={false} className="leaflet-canvas"><Fit cells={cells} centre={centre} zoom={view === 'street' ? 13 : 8}/><TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap contributors"/>
        {cells.map((cell) => { const band = bandOf(cell.pm); return <Rectangle key={cell.id} bounds={cell.bounds} pathOptions={{ color: band.text, weight: view === 'street' ? 1 : 0.5, fillColor: band.color, fillOpacity: view === 'street' ? 0.65 : 0.42 }}><Popup><b>PM2.5 {Math.round(cell.pm)} µg/m³</b><br/>{band.name}{cell.count ? <><br/>{cell.count} readings</> : null}<br/>{formatDateTime(cell.at)}</Popup></Rectangle>; })}</MapContainer></div>
      <div className="us-map-legend">{AQI_BANDS.map((band, i) => <span key={band.name}><i className="us-dot" style={{ background: band.color }}/>{['0–30', '31–60', '61–90', '91–120', '121–250', 'Above 250'][i]}</span>)}</div>
      <p className="us-pad us-muted" role="status">{busy ? 'Loading readings…' : !cells.length ? (view === 'street' ? <>Our sensor has not recorded a drive with GPS yet. Each square here will be about 100 m wide once it does. <Link to="/authority/iot">Open the sensor page</Link></> : 'The regional model isn’t answering right now.') : <>Highest: <b>{Math.round(dirtiest.pm)} µg/m³</b> ({bandOf(dirtiest.pm).name}). {view === 'street' ? 'Average of real readings in each 100 m square.' : 'Each square is about 40 km wide, which is as fine as this model gets. It can’t tell one street from another.'}</>}</p>
    </section>
  </div>;
}
