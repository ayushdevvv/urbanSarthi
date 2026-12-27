import { Link } from 'react-router-dom';
import PageIntro from '../../components/shared/PageIntro.jsx';
import { CITIES, useApp } from '../../context/AppContext.jsx';

export default function SettingsPage() {
  const { dark, setDark, language, toggleLanguage, city, setCity, signedIn, signOut } = useApp();
  return <div className="us-page"><PageIntro title="Settings" description="These choices are kept in this browser."/>
    <section className="panel us-settings">
      <div><span><b>City</b><small>Where maps and air quality start</small></span><select value={city.id} aria-label="City" onChange={(event) => setCity(event.target.value)}>{Object.values(CITIES).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
      <div><span><b>Appearance</b><small>{dark ? 'Dark' : 'Light'}</small></span><button className="utility" type="button" onClick={() => setDark(!dark)}>{dark ? 'Use light' : 'Use dark'}</button></div>
      <div><span><b>Language</b></span><button className="utility" type="button" data-no-translate onClick={toggleLanguage}>{language === 'EN' ? 'हिंदी' : 'English'}</button></div>
      <div><span><b>Access</b><small>{signedIn ? 'Signed in. You can make changes.' : 'Judge demo, view only'}</small></span>{signedIn ? <button className="utility" type="button" onClick={signOut}>Sign out</button> : <Link className="primary" to="/authority/login">Sign in</Link>}</div>
    </section></div>;
}
