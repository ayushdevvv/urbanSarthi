import './authority-readable.css';
import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Activity, Bell, Bot, Camera, Eye, Leaf, LogOut, Map, Menu, Moon, PlayCircle, RadioTower, SlidersHorizontal, Sun, Wind, X } from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';
import BrandMark from '../shared/BrandMark.jsx';
import FloatingAgentWidget from '../shared/FloatingAgentWidget.jsx';
import SavedDataNotice from '../shared/SavedDataNotice.jsx';
import WorkspaceErrorBoundary from '../shared/WorkspaceErrorBoundary.jsx';
import { DEMO_KEY } from '../../pages/authority/AuthorityLoginPage.jsx';
import { api } from '../../services/api/client.js';
import { currentNotices } from '../../utils/format.js';
import { pageName } from '../../pageTitles.js';

const navGroups = [
  { label: 'OVERVIEW', items: [{ label: 'Overview', to: '/authority/control', icon: Activity }] },
  { label: 'TRAFFIC', items: [
    { label: 'Traffic Simulation', to: '/authority/traffic-simulation', icon: PlayCircle },
    { label: 'Signal Plans', to: '/authority/signal-plans', icon: SlidersHorizontal },
    { label: 'Traffic Lab', to: '/authority/traffic-lab', icon: Camera },
    { label: 'Traffic Agent', to: '/authority/traffic-agent', icon: Bot },
  ] },
  { label: 'AIR', items: [
    { label: 'Air Quality', to: '/authority/aqi-forecast', icon: Wind },
    { label: 'CO₂ Emissions', to: '/authority/carbon', icon: Leaf },
  ] },
  { label: 'SENSORS', items: [
    { label: 'Sensor Network', to: '/authority/iot', icon: RadioTower },
    { label: 'Pollution Heatmap', to: '/authority/pollution-heatmap', icon: Map },
  ] },
];
const inDemo = () => { try { return sessionStorage.getItem(DEMO_KEY) === '1'; } catch { return false; } };

export default function AuthorityLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [alertCount, setAlertCount] = useState(0);
  const { dark, setDark, language, toggleLanguage, signedIn, signOut } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const allowed = signedIn || inDemo() || Boolean(location.state?.demo);
  useEffect(() => { setMobileOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!allowed) return undefined;
    let alive = true;
    const count = () => Promise.all([
      api.get('/alerts?status_filter=active&limit=100', { timeoutMs: 12000, fallbackGraceMs: 0 }).catch(() => []),
      api.get('/agent/authority/incidents?limit=100', { timeoutMs: 12000, fallbackGraceMs: 0 }).catch(() => []),
    ]).then(([alerts, reports]) => { if (alive) setAlertCount(currentNotices(alerts).length + reports.filter((item) => ['submitted', 'reviewing'].includes(item.status)).length); });
    count();
    const timer = window.setInterval(count, 60000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [allowed]);
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const close = (event) => { if (event.key === 'Escape') setMobileOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [mobileOpen]);

  if (!allowed) return <Navigate to="/authority/login" replace state={{ from: location.pathname }} />;
  const leave = () => { try { sessionStorage.removeItem(DEMO_KEY); } catch { /* nothing stored */ } signOut(); navigate('/'); };

  return <div className={`app authority-app ${dark ? 'dark' : ''}`}>
    <a className="us-skip" href="#authority-main">Skip to content</a>
    {mobileOpen && <button className="sidebar-scrim" aria-label="Close menu" onClick={() => setMobileOpen(false)} />}
    <aside id="authority-sidebar" className={`sidebar ${mobileOpen ? 'show' : ''}`}>
      <Link to="/" className="us-brand-link" aria-label="UrbanSaarthi home"><BrandMark /></Link>
      <nav className="nav-area" aria-label="Authority pages">{navGroups.map((group) => <section key={group.label}>
        <div className="nav-label">{group.label}</div>
        {group.items.map(({ label, to, icon: Icon }) => <NavLink key={to} to={to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}><Icon size={17} strokeWidth={1.8} aria-hidden="true"/><span>{label}</span></NavLink>)}
      </section>)}</nav>
      <button className="switch" onClick={leave}><LogOut size={15} aria-hidden="true"/> {signedIn ? 'Sign out' : 'Leave the demo'}</button>
    </aside>
    <main className="main" id="authority-main"><header className="topbar">
      <button className="mobile-menu" aria-label={mobileOpen ? 'Close menu' : 'Open menu'} aria-controls="authority-sidebar" aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)}>{mobileOpen ? <X size={20}/> : <Menu size={20}/>}</button>
      <div className="crumb"><b>{pageName(location.pathname)[0]}</b></div>
      <div className="top-actions">
        {!signedIn && <Link className="us-demo-tag" to="/authority/login" state={{ from: location.pathname }} title="Sign in to make changes"><Eye size={14} aria-hidden="true"/><span>Demo · view only</span></Link>}
        <button className="utility us-icon-label" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setDark(!dark)}>{dark ? <Sun size={16}/> : <Moon size={16}/>}<span>{dark ? 'Light' : 'Dark'}</span></button>
        <button className="utility us-lang" lang={language === 'EN' ? 'hi' : 'en'} data-no-translate aria-label={language === 'EN' ? 'हिंदी में देखें' : 'Switch to English'} onClick={toggleLanguage}>{language === 'EN' ? 'हिंदी' : 'English'}</button>
        <Link className="icon-btn us-bell" aria-label={alertCount ? `${alertCount} alerts and reports waiting` : 'Alerts and reports'} to="/authority/alerts"><Bell size={18}/>{alertCount > 0 && <em>{alertCount > 99 ? '99+' : alertCount}</em>}</Link>
      </div>
    </header><SavedDataNotice /><div className="content"><WorkspaceErrorBoundary key={location.pathname}><Outlet /></WorkspaceErrorBoundary></div></main>
    <FloatingAgentWidget mode="authority" />
  </div>;
}
