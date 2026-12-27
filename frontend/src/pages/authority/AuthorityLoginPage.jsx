import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, LogIn } from 'lucide-react';
import BrandMark from '../../components/shared/BrandMark.jsx';
import { api } from '../../services/api/client.js';
import { saveToken } from '../../services/access.js';
import { useApp } from '../../context/AppContext.jsx';

export const DEMO_KEY = 'us_judge_demo';

export default function AuthorityLoginPage() {
  const { signedIn } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const target = typeof location.state?.from === 'string' && location.state.from.startsWith('/authority/') ? location.state.from : '/authority/control';
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (signedIn) navigate(target, { replace: true }); }, [signedIn, navigate, target]);

  async function signIn(event) {
    event.preventDefault();
    if (!password) { setError('Enter the password.'); return; }
    setBusy(true); setError('');
    try {
      const result = await api.post('/access/login', { password }, { timeoutMs: 15000 });
      saveToken(result.access_token, result.expires_in);
    } catch (err) { setError(err?.status ? err.message : 'The server isn’t answering. You can still open the judge demo.'); }
    finally { setBusy(false); setPassword(''); }
  }
  function openDemo() {
    try { sessionStorage.setItem(DEMO_KEY, '1'); } catch { /* the demo opens anyway */ }
    navigate(target, { replace: true, state: { demo: true } });
  }

  return <main className="us-login">
    <div className="us-login-card">
      <BrandMark />
      <h1>Authority workspace</h1>
      <p>For city traffic and air-quality staff.</p>
      <form onSubmit={signIn}>
        <input type="text" name="username" value="authority" autoComplete="username" readOnly hidden/>
        <label htmlFor="authority-password">Password</label>
        <input id="authority-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby={error ? 'login-error' : undefined} aria-invalid={Boolean(error)}/>
        {error && <p id="login-error" className="us-login-error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}><LogIn size={16} aria-hidden="true"/>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="us-login-or"><span>or</span></div>
      <button className="utility us-demo-button" type="button" onClick={openDemo}><Eye size={16} aria-hidden="true"/>Open the judge demo</button>
      <small>The demo shows every page. It is view-only: saving, approving and closing reports need a sign-in.</small>
      <Link to="/">← Back to the home page</Link>
    </div>
  </main>;
}
