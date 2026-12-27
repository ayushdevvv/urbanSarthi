import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useApp } from './context/AppContext.jsx';
import { installSiteTranslation } from './context/translationRuntime.js';
import { titleFor } from './pageTitles.js';
import PortalLanding from './pages/landing/PortalLanding.jsx';
import AuthorityLayout from './components/layout/AuthorityLayout.jsx';
import CitizenLayout from './components/layout/CitizenLayout.jsx';
import RoutePlannerPage from './pages/citizen/RoutePlannerPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import Toast from './components/shared/Toast.jsx';

// Each page is its own download, so the first screen opens quickly on mobile data.
const CommandCenterPage = lazy(() => import('./pages/authority/CommandCenterPage.jsx'));
const AirQualityOverviewPage = lazy(() => import('./pages/authority/AirQualityOverviewPage.jsx'));
const CarbonImpactPage = lazy(() => import('./pages/authority/CarbonImpactPage.jsx'));
const IotNetworkPage = lazy(() => import('./pages/authority/IotNetworkPage.jsx'));
const PollutionHeatmapPage = lazy(() => import('./pages/authority/PollutionHeatmapPage.jsx'));
const FieldLivePage = lazy(() => import('./pages/authority/FieldLivePage.jsx'));
const SettingsPage = lazy(() => import('./pages/authority/SettingsPage.jsx'));
const AlertsPage = lazy(() => import('./pages/authority/AlertsPage.jsx'));
const AuthorityLoginPage = lazy(() => import('./pages/authority/AuthorityLoginPage.jsx'));
const TrafficVisionPage = lazy(() => import('./pages/citizen/TrafficVisionPage.jsx'));
const TrafficAgentPage = lazy(() => import('./pages/authority/TrafficAgentPage.jsx'));
const TrafficSimulationPage = lazy(() => import('./pages/authority/TrafficSimulationPage.jsx'));
const SignalPlansPage = lazy(() => import('./pages/authority/SignalPlansPage.jsx'));
const AirQualityPage = lazy(() => import('./pages/citizen/AirQualityPage.jsx'));
const TransitPage = lazy(() => import('./pages/citizen/TransitPage.jsx'));
const TripsPage = lazy(() => import('./pages/citizen/TripsPage.jsx'));
const TrafficInfoPage = lazy(() => import('./pages/citizen/TrafficInfoPage.jsx'));

function RouteEffects() {
  const { pathname } = useLocation();
  const { language } = useApp();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    document.querySelector('.main, .citizen-content')?.scrollTo?.({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname]);
  useEffect(() => { document.title = titleFor(pathname, language); }, [pathname, language]);
  return null;
}

const go = (to) => <Navigate to={to} replace />;

export default function App() {
  const { dark, language } = useApp();
  useEffect(() => installSiteTranslation(language), [language]);
  return <div className={dark ? 'theme-root dark-theme' : 'theme-root'}>
    <RouteEffects />
    <Suspense fallback={<div className="us-page-loading" role="status">Loading…</div>}>
      <Routes>
        <Route path="/" element={<PortalLanding />} />
        <Route path="/agent" element={go('/citizen')} />
        <Route path="/authority/login" element={<AuthorityLoginPage />} />
        <Route path="/authority" element={<AuthorityLayout />}>
          <Route index element={go('/authority/control')} />
          <Route path="control" element={<CommandCenterPage />} />
          <Route path="traffic-lab" element={<TrafficVisionPage />} />
          <Route path="traffic-agent" element={<TrafficAgentPage />} />
          <Route path="traffic-simulation" element={<TrafficSimulationPage />} />
          <Route path="signal-plans" element={<SignalPlansPage />} />
          <Route path="aqi-forecast" element={<AirQualityOverviewPage />} />
          <Route path="carbon" element={<CarbonImpactPage />} />
          <Route path="iot" element={<FieldLivePage />} />
          <Route path="iot/:section" element={<FieldLivePage />} />
          <Route path="iot-advanced" element={<IotNetworkPage />} />
          <Route path="pollution-heatmap" element={<PollutionHeatmapPage />} />
          <Route path="alerts" element={<AlertsPage />} />
          <Route path="analytics" element={go('/authority/control')} />
          <Route path="sources" element={go('/authority/control')} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="agent" element={go('/authority/traffic-agent')} />
          <Route path="digital-twin" element={go('/authority/signal-plans')} />
          <Route path="signals" element={go('/authority/signal-plans')} />
          <Route path="traffic" element={go('/authority/traffic-lab')} />
          <Route path="traffic-model" element={go('/authority/traffic-lab')} />
          <Route path="traffic-analysis" element={go('/authority/traffic-lab')} />
          <Route path="air-intelligence" element={go('/authority/aqi-forecast')} />
          <Route path="aqi-prediction" element={go('/authority/aqi-forecast')} />
          <Route path="aqi" element={go('/authority/aqi-forecast')} />
          <Route path="*" element={<NotFoundPage inside />} />
        </Route>
        <Route path="/citizen" element={<CitizenLayout />}>
          <Route index element={<RoutePlannerPage />} />
          <Route path="air-quality" element={<AirQualityPage />} />
          <Route path="traffic" element={<TrafficInfoPage />} />
          <Route path="transit" element={<TransitPage />} />
          <Route path="trips" element={<TripsPage />} />
          <Route path="plan" element={go('/citizen')} />
          <Route path="agent" element={go('/citizen')} />
          <Route path="aqi-forecast" element={go('/citizen/air-quality')} />
          <Route path="aqi-vision" element={go('/citizen/air-quality')} />
          <Route path="traffic-vision" element={go('/authority/traffic-lab')} />
          <Route path="*" element={<NotFoundPage inside />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
    <Toast />
  </div>;
}
