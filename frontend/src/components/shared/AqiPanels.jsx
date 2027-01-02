import { AQI_BANDS } from '../../services/cpcb.js';
import { formatTime } from '../../utils/format.js';

/** Coloured strip showing where a value sits on India's six AQI bands. */
export function AqiScale({ aqi }) {
  const position = Math.min(100, Math.max(0, aqi <= 50 ? aqi / 50 / 6 : aqi <= 100 ? (1 + (aqi - 50) / 50) / 6 : Math.min(6, 2 + (aqi - 100) / 100) / 6) * 100);
  return <div className="us-aqi-scale" role="img" aria-label={`AQI ${aqi} on a scale from 0 to 500`}>
    <div>{AQI_BANDS.map((band) => <i key={band.name} style={{ background: band.color }}/>)}<em style={{ left: `${position}%` }}/></div>
    <p aria-hidden="true">{AQI_BANDS.map((band) => <span key={band.name} style={{ '--band': band.color }}><b>{band.name}</b><small>{band.range}</small></span>)}</p>
  </div>;
}

/** Bars for PM2.5 hour by hour. Colours are the CPCB bands. */
export function HourlyPm({ forecast }) {
  const rows = forecast.filter((row) => row.pm25 != null).slice(0, 25);
  if (rows.length < 4) return <p className="us-muted">The hourly forecast isn’t available for this place.</p>;
  const top = Math.max(60, ...rows.map((row) => row.pm25));
  return <div className="us-hourly">
    <div className="us-hourly-bars" role="img" aria-label={`PM2.5 for the next ${rows.length - 1} hours, from ${Math.round(Math.min(...rows.map((r) => r.pm25)))} to ${Math.round(Math.max(...rows.map((r) => r.pm25)))} micrograms`}>
      {rows.map((row, index) => <div key={row.time} title={`${formatTime(row.time)}: ${Math.round(row.pm25)} µg/m³ (${row.pm25Band?.name})`}>
        <span>{index % 3 === 0 ? Math.round(row.pm25) : ''}</span><i style={{ height: `calc((100% - 38px) * ${Math.max(0.03, row.pm25 / top).toFixed(3)})`, background: row.pm25Band?.color }}/>
        <small>{index % 3 === 0 ? (index === 0 ? 'Now' : formatTime(row.time).replace(':00', '')) : ''}</small>
      </div>)}
    </div>
  </div>;
}
