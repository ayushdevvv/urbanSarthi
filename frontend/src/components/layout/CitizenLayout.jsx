import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Bus, CarFront, MapPin, Moon, Route, Star, Sun, Wind } from 'lucide-react';
import { CITIES, useApp } from '../../context/AppContext.jsx';
import BrandMark from '../shared/BrandMark.jsx';
import FloatingAgentWidget from '../shared/FloatingAgentWidget.jsx';
import SavedDataNotice from '../shared/SavedDataNotice.jsx';
import WorkspaceErrorBoundary from '../shared/WorkspaceErrorBoundary.jsx';

const links = [
  { to: '/citizen', label: 'Route planner', short: 'Route', icon: Route, end: true },
  { to: '/citizen/air-quality', label: 'Air quality', short: 'Air', icon: Wind },
  { to: '/citizen/traffic', label: 'Traffic', short: 'Traffic', icon: CarFront },
  { to: '/citizen/transit', label: 'Metro & bus', short: 'Metro', icon: Bus },
  { to: '/citizen/trips', label: 'My trips', short: 'Trips', icon: Star },
];

export default function CitizenLayout() {
  const { dark, setDark, language, toggleLanguage, city, setCity } = useApp();
  const { pathname } = useLocation();
  return <div className={`citizen-app us-citizen ${dark ? 'dark' : ''}`}>
    <a className="us-skip" href="#citizen-main">Skip to content</a>
    <header className="citizen-header">
      <Link className="citizen-brand-button us-brand-link" aria-label="UrbanSaarthi home" to="/"><BrandMark /></Link>
      <nav className="citizen-nav" aria-label="Citizen pages">{links.map(({ to, label, short, icon: Icon, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `citizen-nav-item ${isActive ? 'active' : ''}`}><Icon size={17} aria-hidden="true"/><span className="us-nav-long">{label}</span><span className="us-nav-short" aria-hidden="true">{short}</span></NavLink>)}</nav>
      <div className="citizen-actions">
        <label className="us-city"><MapPin size={15} aria-hidden="true"/><span className="us-sr">City</span><select value={city.id} onChange={(event) => setCity(event.target.value)}>{Object.values(CITIES).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <button className="utility us-icon-label" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setDark(!dark)}>{dark ? <Sun size={16}/> : <Moon size={16}/>}<span>{dark ? 'Light' : 'Dark'}</span></button>
        <button className="utility us-lang" lang={language === 'EN' ? 'hi' : 'en'} data-no-translate aria-label={language === 'EN' ? 'हिंदी में देखें' : 'Switch to English'} onClick={toggleLanguage}>{language === 'EN' ? 'हिंदी' : 'English'}</button>
      </div>
    </header>
    <SavedDataNotice />
    <main className="citizen-content" id="citizen-main"><WorkspaceErrorBoundary key={`${pathname}:${city.id}`}><Outlet /></WorkspaceErrorBoundary></main>
    <footer className="citizen-footer"><span>UrbanSaarthi, by Team Navkalp</span><span>Emergency: <a href="tel:112">112</a> · Ambulance: <a href="tel:108">108</a></span><Link to="/">Switch portal</Link></footer>
    <FloatingAgentWidget mode="citizen" />
  </div>;
}
