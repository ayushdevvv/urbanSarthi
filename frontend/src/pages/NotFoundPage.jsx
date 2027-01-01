import { Link, useLocation } from 'react-router-dom';
import BrandMark from '../components/shared/BrandMark.jsx';
import './not-found.css';

export default function NotFoundPage({ inside = false }) {
  const { pathname } = useLocation();
  const home = pathname.startsWith('/authority') ? '/authority/control' : pathname.startsWith('/citizen') ? '/citizen' : '/';
  return <main className={`us-notfound ${inside ? 'is-inside' : ''}`}>
    {!inside && <BrandMark />}
    <strong>404</strong><h1>This page doesn’t exist</h1><p>The link may be old or mistyped.</p>
    <div><Link className="primary" to={home}>{home === '/' ? 'Go to the home page' : 'Back to the main page'}</Link>{home !== '/' && <Link className="utility" to="/">Switch portal</Link>}</div>
  </main>;
}
