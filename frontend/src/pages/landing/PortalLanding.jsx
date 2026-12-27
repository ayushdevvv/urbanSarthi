import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, Bus, CarFront, Megaphone, Menu, Moon, Navigation, PlayCircle, RadioTower, Route, Sun, Video, Wind, X } from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';
import { loadAirReport } from '../../services/airQuality.js';
import './landing.css';

const features = [
  [Route, 'Route planner', 'Real road routes with time, distance and CO₂ for your vehicle.', '/citizen'],
  [Wind, 'Air quality', 'Today’s Indian AQI, health advice and the best hours to go out.', '/citizen/air-quality'],
  [CarFront, 'Traffic near you', 'Which roads around you are heavy, slow or moving.', '/citizen/traffic'],
  [Bus, 'Metro and bus', 'Plan a Delhi or Lucknow metro trip, find stops nearby.', '/citizen/transit'],
  [Megaphone, 'Report a road problem', 'Tell the city about a pothole, flooding or a broken signal.', '/citizen?help=report'],
  [PlayCircle, 'Traffic simulation', 'Test 12 signal plans on the same traffic, before and after.', '/authority/traffic-simulation'],
  [Video, 'Traffic Lab', 'Count vehicles in a photo or video with our YOLO model.', '/authority/traffic-lab'],
  [RadioTower, 'Sensor network', 'Our own ESP32 air sensor, carried on a vehicle.', '/authority/iot'],
];
const steps = [
  ['Sense', 'An ESP32 with an SPS30 dust sensor and GPS rides on a vehicle and sends PM2.5 for each street. Cameras count vehicles.'],
  ['Predict', 'A model trained on simulated traffic warns of queues 30 to 60 minutes ahead.'],
  ['Test', 'New signal timings run in the SUMO simulator first, so we know their effect on waiting and emissions.'],
  ['Act', 'City staff approve the plan. Citizens get cleaner routes and health advice.'],
];
const sources = ['OpenStreetMap (roads, places, routes)', 'Copernicus CAMS through Open-Meteo (air quality)', 'TomTom (live road speeds, where connected)', 'Eclipse SUMO (traffic simulation)', 'CPCB (Indian AQI scale)', 'Our own ESP32 sensor node'];

export default function PortalLanding() {
  const { dark, setDark, language, toggleLanguage, city } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const [air, setAir] = useState(null);
  useEffect(() => { let alive = true; setAir(null); loadAirReport(city.latitude, city.longitude).then((report) => { if (alive) setAir(report); }).catch(() => {}); return () => { alive = false; }; }, [city]);
  const links = [['#features', 'Features'], ['#how', 'How it works'], ['#sources', 'Data and team']].map(([href, label]) => <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>);

  return <div className={`lp us-lp ${dark ? 'dark' : ''}`}>
    <header className="lp-nav lp-nav-scrolled"><div className="lp-nav-inner">
      <a className="lp-brand" href="#top"><img className="lp-brand-mark" src="/urbansaarthi-logo.png" alt=""/><span className="lp-brand-text"><strong>UrbanSaarthi</strong></span></a>
      <nav className="lp-nav-links" aria-label="On this page">{links}</nav>
      <div className="lp-nav-right">
        <button className="lp-tool" type="button" onClick={() => setDark(!dark)} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button>
        <button className="lp-tool us-lang" type="button" lang={language === 'EN' ? 'hi' : 'en'} data-no-translate onClick={toggleLanguage}>{language === 'EN' ? 'हिंदी' : 'English'}</button>
        <button className="lp-menu-btn" type="button" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={20}/> : <Menu size={20}/>}</button>
      </div></div>
      {menuOpen && <div className="lp-mobile-menu">{links}</div>}
    </header>
    <main id="top">
      <section className="lp-hero"><div className="lp-hero-grid"/><div className="lp-hero-inner">
        <div className="lp-hero-copy">
          <h1>Less waiting at signals. <span>Cleaner air on the way.</span></h1>
          <p>UrbanSaarthi helps city teams test signal timings before using them, and helps people choose a better route and time to travel.</p>
          <div className="lp-hero-actions"><Link className="lp-btn lp-btn-primary lp-btn-lg" to="/citizen"><Navigation size={18}/>Plan my route</Link><Link className="lp-btn lp-btn-outline lp-btn-lg" to="/authority/login"><Building2 size={18}/>City team</Link></div>
        </div>
        <div className="us-lp-card">
          <small>Signals timed for a busy north–south road, against fixed timing</small>
          <div><span><b>−28%</b>waiting per vehicle</span><span><b>−31%</b>vehicles in queues</span><span><b>−7%</b>CO₂</span></div>
          <p>Measured in the SUMO simulator, average of 5 runs on a sample road grid.</p>
          <Link to="/authority/traffic-simulation?plan=scenario-plan-1">See it play out <ArrowRight size={16}/></Link>
        </div>
      </div>
      {air && <Link className="us-lp-air" to="/citizen/air-quality" style={{ '--band': air.band.color }}><i/><span>Air in {city.name} now</span><b>AQI {air.aqi}, {air.band.name}</b><ArrowRight size={16}/></Link>}
      </section>
      <section className="lp-section" id="features"><div className="lp-section-head"><h2>What you can do</h2></div>
        <div className="lp-feature-grid">{features.map(([Icon, title, text, to]) => <Link className="lp-feature" key={title} to={to}><span className="lp-feature-icon"><Icon size={20}/></span><h3>{title}</h3><p>{text}</p></Link>)}</div></section>
      <section className="lp-section" id="how"><div className="lp-section-head"><h2>How it works</h2></div><ol className="us-lp-steps">{steps.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}</ol></section>
      <section className="lp-section" id="sources"><div className="us-lp-about"><div><h2>Where the data comes from</h2><ul>{sources.map((item) => <li key={item}>{item}</li>)}</ul></div><div><h2>Who we are</h2><p>Team Navkalp, students at the Centre for Advanced Studies, AKTU Lucknow. We build the software and the sensor hardware ourselves.</p><p>This is a working prototype. It does not control real traffic signals, and simulation results are not measurements from a real junction.</p></div></div></section>
    </main>
    <footer className="lp-footer"><div className="lp-footer-inner"><span className="lp-footer-brand">UrbanSaarthi</span><span>Emergency: <a href="tel:112">112</a></span></div></footer>
  </div>;
}
