import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CloudOff } from 'lucide-react';
import { formatTime } from '../../utils/format.js';

/** Says so when a page is showing saved values because the server did not answer. */
export default function SavedDataNotice() {
  const { pathname } = useLocation();
  const [stale, setStale] = useState({});
  useEffect(() => { setStale({}); }, [pathname]);
  useEffect(() => {
    const listen = ({ detail }) => {
      if (!detail?.path || detail.routePath !== window.location.pathname) return;
      setStale((old) => {
        if (detail.type === 'snapshot') return { ...old, [detail.path]: detail.cachedAt };
        if (detail.type === 'fresh' && old[detail.path]) { const next = { ...old }; delete next[detail.path]; return next; }
        return old;
      });
    };
    window.addEventListener('urbansaarthi:data-status', listen);
    return () => window.removeEventListener('urbansaarthi:data-status', listen);
  }, []);
  const times = Object.values(stale);
  if (!times.length) return null;
  return <div className="us-saved-notice" role="status"><CloudOff size={15} aria-hidden="true"/>Our server isn’t answering, so some values on this page are saved ones from {formatTime(Math.min(...times))}.</div>;
}
