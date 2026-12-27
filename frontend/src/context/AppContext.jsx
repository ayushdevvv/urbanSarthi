import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { clearToken, readToken } from '../services/access.js';

const AppContext = createContext(null);
const read = (key, fallback) => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* choice then lasts for this visit only */ } };

// The first city is the default. Pages that need a starting place read it from here.
export const CITIES = {
  lucknow: { id: 'lucknow', name: 'Lucknow', label: 'Lucknow, Uttar Pradesh', latitude: 26.8467, longitude: 80.9462, trip: ['Charbagh Railway Station, Lucknow', 'Hazratganj, Lucknow'], metro: ['Charbagh', 'Munshi Pulia'] },
  delhi: { id: 'delhi', name: 'Delhi', label: 'New Delhi, Delhi', latitude: 28.6139, longitude: 77.2090, trip: ['New Delhi Railway Station', 'India Gate, New Delhi'], metro: ['Rajiv Chowk', 'Akshardham'] },
  goa: { id: 'goa', name: 'Goa', label: 'Panaji, Goa', latitude: 15.4909, longitude: 73.8278, trip: ['Panaji, Goa', 'Calangute, Goa'], metro: null },
  kanpur: { id: 'kanpur', name: 'Kanpur', label: 'Kanpur, Uttar Pradesh', latitude: 26.4499, longitude: 80.3319, trip: ['Kanpur Central Railway Station', 'IIT Kanpur'], metro: null },
  mumbai: { id: 'mumbai', name: 'Mumbai', label: 'Mumbai, Maharashtra', latitude: 19.0760, longitude: 72.8777, trip: ['CSMT, Mumbai', 'IIT Bombay, Mumbai'], metro: null },
};

export function AppProvider({ children }) {
  const [dark, setDarkState] = useState(() => read('us_dark', '0') === '1');
  const [language, setLanguage] = useState(() => (read('us_language', 'EN') === 'HI' ? 'HI' : 'EN'));
  const [cityId, setCityState] = useState(() => (CITIES[read('us_city', '')] ? read('us_city', '') : 'lucknow'));
  const [signedIn, setSignedIn] = useState(() => Boolean(readToken()));
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);

  const setDark = useCallback((next) => { setDarkState(Boolean(next)); write('us_dark', next ? '1' : '0'); }, []);
  const toggleLanguage = useCallback(() => setLanguage((current) => { const next = current === 'EN' ? 'HI' : 'EN'; write('us_language', next); return next; }), []);
  const setCity = useCallback((id) => { if (CITIES[id]) { setCityState(id); write('us_city', id); } }, []);
  const notify = useCallback((message) => { setToast(message); window.clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(''), 4200); }, []);

  useEffect(() => {
    const sync = () => setSignedIn(Boolean(readToken()));
    window.addEventListener('urbansaarthi:access', sync);
    return () => window.removeEventListener('urbansaarthi:access', sync);
  }, []);
  useEffect(() => { document.documentElement.lang = language === 'HI' ? 'hi' : 'en'; }, [language]);
  useEffect(() => { document.documentElement.style.colorScheme = dark ? 'dark' : 'light'; }, [dark]);

  const value = useMemo(() => ({ dark, setDark, language, toggleLanguage, city: CITIES[cityId], setCity, signedIn, signOut: clearToken, toast, notify }), [dark, setDark, language, toggleLanguage, cityId, setCity, signedIn, toast, notify]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider');
  return context;
}
