import './authority-readable.css';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Activity, Bell, Bot, Camera, House, Leaf, Menu, Moon, RadioTower, Sun, Wind, Network, SlidersHorizontal } from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';
import BrandMark from '../shared/BrandMark.jsx';
import FloatingAgentWidget from '../shared/FloatingAgentWidget.jsx';
import WorkspaceErrorBoundary from '../shared/WorkspaceErrorBoundary.jsx';

const navGroups = [
  { label: 'OVERVIEW', items: [
    { label: 'Overview', to: '/authority/control', icon: Activity },
  ]},
  { label: 'TRAFFIC', items: [
    { label: 'Traffic Lab', to: '/authority/traffic-lab', icon: Camera },
    { label: 'Traffic Agent', to: '/authority/traffic-agent', icon: Bot },
    { label: 'Traffic Simulation', to: '/authority/traffic-simulation', icon: Activity },
    { label: 'Signal Plans', to: '/authority/signal-plans', icon: SlidersHorizontal },
  ]},
  { label: 'AIR QUALITY', items: [
    { label: 'AQI Forecast', to: '/authority/aqi-forecast', icon: Wind },
    { label: 'CO₂ Emissions', to: '/authority/carbon', icon: Leaf },
  ]},
  { label: 'FIELD NETWORK', items: [
    { label: 'IoT sensor network', to: '/authority/iot', icon: RadioTower },
    { label: 'Pollution Heatmap', to: '/authority/pollution-heatmap', icon: Wind },
  ]},
];
const meta = {
  '/authority/control': ['Overview', 'Overview'],
  '/authority/traffic-lab': ['Traffic', 'Traffic Lab'],
  '/authority/traffic-agent': ['Traffic', 'Traffic Agent'],
  '/authority/signal-plans': ['Traffic', 'Signal Plans'],
  '/authority/air-intelligence': ['Air quality', 'AQI overview'],
  '/authority/aqi-forecast': ['Air quality', 'AQI Forecast'],
  '/authority/traffic-simulation': ['Traffic', 'Traffic Simulation'],
  '/authority/carbon': ['Air quality', 'CO₂ Emissions'],
  '/authority/iot': ['Field network', 'IoT sensor network'],
  '/authority/pollution-heatmap': ['Field network', 'Pollution Heatmap'],
  '/authority/analytics': ['Insights', 'City analytics'],
  '/authority/sources': ['Manage', 'Data sources'],
  '/authority/settings': ['Manage', 'Settings'],
};
export default function AuthorityLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { dark, setDark, language, toggleLanguage } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => { setMobileOpen(false); }, [location.pathname]);
  const [crumb, title] = meta[location.pathname] || (location.pathname.startsWith('/authority/iot') ? meta['/authority/iot'] : meta['/authority/control']);
  return <div className={`app authority-app ${dark ? 'dark' : ''}`}>
    {mobileOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <aside id="authority-sidebar" className={`sidebar ${mobileOpen ? 'show' : ''}`}>
      <BrandMark />
      <nav className="nav-area" aria-label="Authority navigation">{navGroups.map((group) => <section key={group.label}>
        <div className="nav-label">{group.label}</div>
        {group.items.map(({ label, to, icon: Icon }) => <NavLink end key={to} to={to} className={({ isActive }) => `nav-item ${isActive || (to === '/authority/iot' && location.pathname.startsWith('/authority/iot/')) || (to === '/authority/air-intelligence' && location.pathname === '/authority/aqi-forecast') ? 'active' : ''}`} onClick={() => setMobileOpen(false)}>
          <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
        </NavLink>)}
      </section>)}</nav>
      <button className="switch" onClick={() => navigate('/')}>← Switch portal</button>
    </aside>
    <main className="main"><header className="topbar">
      <button className="mobile-menu" aria-label={mobileOpen ? "Close navigation" : "Open navigation"} aria-controls="authority-sidebar" aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)}><Menu size={20}/></button>
      <div className="crumb"><small>UrbanSaarthi&nbsp; › &nbsp;{crumb}</small><h1>{title}</h1></div>
      <div className="top-actions"><div className="workspace-status"><i/><span>Monitoring workspace</span></div>
        <button className="utility" aria-label={dark ? 'Switch to light appearance' : 'Switch to dark appearance'} title={dark ? 'Switch to light appearance' : 'Switch to dark appearance'} onClick={() => setDark(!dark)}>{dark ? <Sun size={15}/> : <Moon size={15}/>} {dark ? 'Light' : 'Dark'}</button>
        <button className="utility" aria-label={language === 'EN' ? 'Switch language to Hindi' : 'Switch language to English'} onClick={toggleLanguage}><span className="hindi">हि</span>{language === 'EN' ? 'हिंदी' : 'English'}</button>
        <button className="utility" aria-label="Switch to main portal" onClick={() => navigate('/')}><House size={15}/> Main portal</button>
        <button className="icon-btn" aria-label="Alerts" onClick={() => navigate('/authority/air-intelligence')}><Bell size={18}/></button>
      </div>
    </header><div className="content"><WorkspaceErrorBoundary key={location.pathname}><Outlet /></WorkspaceErrorBoundary></div></main>
    <FloatingAgentWidget mode="authority" />
  </div>;
}
