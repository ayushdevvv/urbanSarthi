import { useState } from 'react';
import { ArrowRight, Building2, BusFront, CarFront, Check, Leaf, Menu, Moon, Navigation, Route, Sun, TrafficCone, Video, Wind, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext.jsx';
import './landing.css';

const snapshot = { vehicles: 1408, queue: 1350, forecast: 1475, roads: 80, accuracy: 83.4 };
const num = (n) => n.toLocaleString('en-IN');

const features = [
  [Wind, 'Air quality', 'Check current AQI readings and the forecast before you step out.', '/citizen/air-quality'],
  [CarFront, 'Traffic conditions', 'See road conditions and congestion levels across the city network.', '/citizen/traffic'],
  [BusFront, 'Public transit', 'Explore transit options for your everyday journeys.', '/citizen/transit'],
  [Route, 'My trips', 'Keep your journeys in one place and come back to them.', '/citizen/trips'],
  [Video, 'Traffic Lab', 'Analyse traffic footage for city operations.', '/authority/traffic-lab'],
  [TrafficCone, 'Signal plans', 'Review signal timing plans for busy junctions.', '/authority/digital-twin'],
];

export default function PortalLanding() {
  const navigate = useNavigate();
  const { dark, setDark, language, toggleLanguage } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const goTo = (id) => { setMenuOpen(false); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); };
  const citizen = () => navigate('/citizen');
  const authority = () => navigate('/authority/control');
  const links = <><button type="button" onClick={() => goTo('features')}>Features</button><button type="button" onClick={() => goTo('portals')}>Portals</button></>;

  return <div className={`lp ${dark ? 'dark' : ''}`}>
    <header className="lp-nav lp-nav-scrolled">
      <div className="lp-nav-inner">
        <button className="lp-brand" type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
          <img className="lp-brand-mark" src="/urbansaarthi-logo.png" alt="" />
          <span className="lp-brand-text"><strong>UrbanSaarthi</strong></span>
        </button>
        <nav className="lp-nav-links">{links}</nav>
        <div className="lp-nav-right">
          <button className="lp-tool" type="button" onClick={() => setDark(!dark)} aria-label={dark ? 'Light' : 'Dark'}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
          <button className="lp-tool" type="button" onClick={toggleLanguage}>{language === 'EN' ? 'हिंदी' : 'English'}</button>
          <button className="lp-btn lp-btn-primary" type="button" onClick={citizen}>Start now <ArrowRight size={15} /></button>
          <button className="lp-menu-btn" type="button" aria-label="Menu" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={20} /> : <Menu size={20} />}</button>
        </div>
      </div>
      {menuOpen && <div className="lp-mobile-menu">{links}<button type="button" className="lp-mobile-cta" onClick={citizen}>Start now</button></div>}
    </header>

    <section className="lp-hero">
      <div className="lp-hero-grid" />
      <div className="lp-hero-inner">
        <div className="lp-hero-copy">
          <span className="lp-pill"><Leaf size={13} /> A smarter way through the city</span>
          <h1>Move better. <span>Breathe easier.</span></h1>
          <p>One calm place to explore road conditions, plan cleaner journeys, check air quality and understand how the city moves.</p>
          <div className="lp-hero-actions">
            <button className="lp-btn lp-btn-primary lp-btn-lg" type="button" onClick={citizen}><Navigation size={17} /> Citizen portal</button>
            <button className="lp-btn lp-btn-outline lp-btn-lg" type="button" onClick={authority}><Building2 size={17} /> Authority portal</button>
          </div>
          <div className="lp-hero-checks">{['Easy access', 'Multi-city mobility', 'Air quality insights'].map((t) => <span key={t}><Check size={14} /> {t}</span>)}</div>
        </div>
        <div className="lp-hero-visual">
          <div className="lp-mock">
            <div className="lp-mock-bar"><i /><i /><i /><span>City model overview</span></div>
            <div className="lp-mock-body">
              <div className="lp-empty-doc"><TrafficCone size={21} /><div><strong>Traffic snapshot</strong><span>SUMO traffic forecast for Delhi NCR</span></div></div>
              {[['Vehicles', 'Latest model frame', snapshot.vehicles], ['Current queue', 'Vehicles halted', snapshot.queue], ['Expected queue', '30 minutes ahead', snapshot.forecast]].map(([title, note, value]) =>
                <div className="lp-empty-result" key={title}><CarFront size={18} /><div><strong>{title}</strong><span>{note}</span></div><b>{num(value)}</b></div>)}
              <div className="lp-mock-ready"><span>Trained traffic model</span><span>Simulation observations</span></div>
            </div>
          </div>
          <div className="lp-float lp-float-a"><Wind size={16} /><span>Air quality</span></div>
          <div className="lp-float lp-float-b"><Route size={16} /><span>Cleaner journeys</span></div>
        </div>
      </div>
      <div className="lp-stats">
        {[[num(snapshot.queue), 'Current network queue'], [num(snapshot.forecast), 'Expected queue'], [snapshot.roads, 'Road segments'], [`${snapshot.accuracy}%`, 'Level accuracy on held out runs']].map(([v, l]) => <div key={l}><strong>{v}</strong><span>{l}</span></div>)}
      </div>
    </section>

    <section className="lp-section" id="features">
      <div className="lp-section-head"><span className="lp-eyebrow">FEATURES</span><h2>Everything you need to move through the city</h2><p>Tools for everyday journeys and for the teams who run the roads.</p></div>
      <div className="lp-feature-grid">
        {features.map(([Icon, title, text, to], i) => <div className="lp-feature" key={title} role="link" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => navigate(to)} onKeyDown={(e) => e.key === 'Enter' && navigate(to)}>
          <div className="lp-feature-top"><span className="lp-feature-icon"><Icon size={20} /></span><span className="lp-feature-num">0{i + 1}</span></div>
          <h3>{title}</h3><p>{text}</p>
        </div>)}
      </div>
    </section>

    <section className="lp-section" id="portals">
      <div className="lp-split">
        <div className="lp-split-copy"><span className="lp-eyebrow">CHOOSE YOUR EXPERIENCE</span><h2>One city, two ways in.</h2><p>Citizens plan their day. City teams watch the network and act on it.</p></div>
        <div className="lp-gates">
          <button type="button" className="lp-gate" onClick={citizen}><div className="lp-gate-top"><Navigation size={18} /><strong>Citizen portal</strong><ArrowRight size={18} /></div><p>For everyday journeys.</p></button>
          <button type="button" className="lp-gate" onClick={authority}><div className="lp-gate-top"><Building2 size={18} /><strong>Authority portal</strong><ArrowRight size={18} /></div><p>For city operations.</p></button>
        </div>
      </div>
    </section>

    <section className="lp-cta"><div className="lp-cta-inner"><h2>Move better. Breathe easier.</h2><p>Start with the citizen portal and see how your city is moving.</p><button className="lp-btn lp-btn-white lp-btn-lg" type="button" onClick={citizen}>Start now <ArrowRight size={16} /></button></div></section>
    <footer className="lp-footer"><div className="lp-footer-inner"><span className="lp-footer-brand">UrbanSaarthi</span><span>Air quality & traffic intelligence</span><span>Emergency: 112</span></div></footer>
  </div>;
}
