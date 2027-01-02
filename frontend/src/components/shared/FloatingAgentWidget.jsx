import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { LocateFixed, MessageCircle, Phone, Send, X } from 'lucide-react';
import { api } from '../../services/api/client.js';
import { useApp } from '../../context/AppContext.jsx';
import { planMetroJourney } from '../../services/metroPlanner.js';
import { hindiMetroTrip, hindiNameOf } from '../../services/hindiStations.js';
import { toHindi } from '../../context/translationRuntime.js';
import { findPlace, locateMe } from '../../services/places.js';
import { formatDateTime } from '../../utils/format.js';
import PlaceField from './PlaceField.jsx';
import './floating-agent.css';

const TYPES = [['accident', 'Accident'], ['waterlogging', 'Waterlogging'], ['road_damage', 'Pothole or damaged road'], ['signal_failure', 'Broken signal'], ['traffic_congestion', 'Blocked road or jam'], ['other', 'Something else']];
const SEVERITY = [['medium', 'Slowing traffic'], ['high', 'Blocking the road'], ['low', 'Minor']];
const STATUS = { submitted: 'Received, waiting for review', reviewing: 'Being looked at', verified: 'Confirmed by the city team', resolved: 'Fixed', dismissed: 'Closed without action' };

/** Shows **bold** and bullet lines; everything else stays plain text. */
function Rich({ text }) {
  return String(text).split('\n').map((line, index) => {
    const bullet = /^\s*[•*-]\s+/.test(line);
    const parts = line.replace(/^\s*[•*-]\s+/, '').split(/\*\*(.+?)\*\*/g);
    return line.trim() ? <p key={index} className={bullet ? 'is-bullet' : ''}>{parts.map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}</p> : null;
  });
}

/** Choices and health questions that mention the metro need the air as well, so the server answers them. */
const ADVICE = /\b(or|vs|versus|ya|better|best|safer?|should|bike|car|cab|auto|scooter|asthma\w*|inhaler|breath\w*|lungs?|heart|pregnan\w*|child|children|kids?|baby|elderly|pollut\w*|air|aqi)\b|(?:^|\s)या(?:\s|$)|दमा|अस्थमा|साँस|सांस|दिल (?:की|के)|गर्भवती|बच्च|बुज़?ुर्ग|बाइक|ऑटो|हवा/i;

/** Metro questions are answered on the device from the line map. */
function metroAnswer(query, cityId, siteInHindi) {
  if (!/metro|मेट्रो/i.test(query) || ADVICE.test(query) || /\b(last|first|time|timings?|when|nearest|open|close)\b|कब|समय|आख़?िरी|पहली|नज़?दीक/i.test(query)) return null;
  const hindi = siteInHindi || /[\u0900-\u097f]/.test(query);
  const named = hindiMetroTrip(query);
  const match = /from\s+(.+?)\s+to\s+(.+?)(?:\s+(?:by|on|via)\s+metro)?[?.!]*$/i.exec(query.replace(/^\s*metro\s+/i, ''));
  if (!match && !named) return hindi ? 'दोनों स्टेशन बताएँ, जैसे **“चारबाग से हज़रतगंज मेट्रो”**। पूरी जानकारी “मेट्रो और बस” पेज पर है।' : 'Tell me both stations, for example **“metro from Charbagh to Hazratganj”**. The full planner is on the Metro & bus page.';
  const [start, end] = named || [match[1], match[2]];
  const result = planMetroJourney(start, end, ['lucknow', 'delhi'].includes(cityId) ? cityId : null);
  if (!result.options.length) return hindi ? 'इन दोनों स्टेशनों के बीच मेट्रो का रास्ता नहीं मिला। मेरे पास सिर्फ़ लखनऊ और दिल्ली की मेट्रो है।' : `${result.reason} I have the Lucknow and Delhi metro only.`;
  const best = result.options[0];
  if (hindi) return `**${hindiNameOf(result.from.name)} → ${hindiNameOf(result.to.name)}: लगभग ${best.minutes} मिनट**\n${best.legs.map((leg) => (leg.kind === 'walk' ? `• ${hindiNameOf(leg.to)} तक पैदल, ${leg.minutes} मिनट` : `• ${toHindi(leg.line) || leg.line}: ${hindiNameOf(leg.from)} से ${hindiNameOf(leg.to)}, ${leg.stops} स्टेशन`)).join('\n')}\nसमय लाइन के नक़्शे से अनुमानित है।`;
  return `**${result.from.name} → ${result.to.name}: about ${best.minutes} min**\n${best.legs.map((leg) => (leg.kind === 'walk' ? `• Walk to ${leg.to}, ${leg.minutes} min` : `• ${leg.line}: ${leg.from} to ${leg.to}, ${leg.stops} stops`)).join('\n')}\nTimes are estimates from the line map.`;
}

/** "Bike or metro from A to B?": the server compares the air and the road, and the line map here adds the metro time. */
const METRO_HINT = /(?:For stations and time, ask “metro from Charbagh to Hazratganj”\.|[^\n।]*“चारबाग से हज़रतगंज मेट्रो”[^\n।]*।)/;
function withMetroTime(text, query, cityId, hindi) {
  const match = /from\s+(.+?)\s+to\s+(.+?)[?.!]*$/i.exec(query);
  const named = hindiMetroTrip(query) || (match && [match[1], match[2].replace(/\s+by\s.*$/i, '')]);
  if (!text || !/metro|मेट्रो/i.test(query) || !METRO_HINT.test(text) || !named) return text;
  const trip = planMetroJourney(named[0], named[1], ['lucknow', 'delhi'].includes(cityId) ? cityId : null), best = trip.options[0];
  if (!best) return text;
  const stops = best.legs.reduce((sum, leg) => sum + (leg.stops || 0), 0);
  return text.replace(METRO_HINT, hindi ? `**मेट्रो से:** ${hindiNameOf(trip.from.name)} से ${hindiNameOf(trip.to.name)}, लगभग ${best.minutes} मिनट, ${stops} स्टेशन।` : `**By metro:** ${trip.from.name} to ${trip.to.name}, about ${best.minutes} min, ${stops} stops.`);
}

export default function FloatingAgentWidget({ mode = 'citizen' }) {
  const staff = mode === 'authority';
  const { city, language } = useApp();
  const [params] = useSearchParams();
  const wantsReport = !staff && params.get('help') === 'report';
  const [open, setOpen] = useState(wantsReport);
  const [tab, setTab] = useState(wantsReport ? 'report' : 'chat');
  const ideas = staff ? ['Which signal plan works best?', 'What does the off peak plan do?', 'Which reports need attention?', 'How good is the queue forecast?'] : [`How is the air in ${city.name}?`, `From ${city.trip[0].split(',')[0]} to ${city.trip[1].split(',')[0]}`, `Traffic near ${city.trip[1].split(',')[0]}`];
  const [messages, setMessages] = useState([{ from: 'app', text: staff ? 'Hello. Ask me about signal plans, citizen reports, the queue forecast, traffic or air.' : 'Hello! Ask me for a route, traffic, metro or air quality. You can also report a road problem.' }]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState({ type: 'road_damage', place: '', text: '', severity: 'medium' });
  const [filed, setFiled] = useState('');
  const [trackId, setTrackId] = useState('');
  const [tracked, setTracked] = useState(null);
  const [error, setError] = useState('');
  const [tucked, setTucked] = useState(false);
  const end = useRef(null), input = useRef(null), launcher = useRef(null);
  useEffect(() => { if (open && tab === 'chat') end.current?.scrollIntoView({ block: 'end' }); }, [messages, busy, open, tab]);
  useEffect(() => {
    if (!open) return undefined;
    if (window.matchMedia('(hover: hover)').matches) input.current?.focus();
    const close = (event) => { if (event.key === 'Escape') { setOpen(false); launcher.current?.focus(); } };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);

  // Once the page is scrolled the button shrinks to its icon, so it covers less of the page.
  useEffect(() => {
    const onScroll = () => setTucked((document.querySelector('.authority-app .main')?.scrollTop || window.scrollY) > 60);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  /**
   * text is what the person sees as their message. `options.query` is what is really asked (a button, or an answer to
   * "where is it?"), and `options.point` is their own position, used only after they press "Use my location".
   */
  async function ask(text, options = {}) {
    const shown = text.trim();
    if (shown.length < 2 || busy) return;
    const last = messages.at(-1);
    const fillsIn = !options.query && last?.completeWith && shown.length <= 60 && !/[?]|\b(how|what|which|why|traffic|air|aqi|from|report|metro|nearest)\b/i.test(shown);
    const question = options.query || (fillsIn ? last.completeWith.replace('{place}', shown) : shown);
    const replyLanguage = options.language || (fillsIn ? last.language : null);
    const hindi = language === 'HI' || replyLanguage === 'hi';
    setQuery(''); setBusy(true);
    setMessages((old) => [...old, { from: 'me', text: shown, asked: question }]);
    let reply;
    try {
      const metro = staff ? null : metroAnswer(question, city.id, language === 'HI');
      if (metro) reply = { text: metro };
      else {
        const data = await api.post(staff ? '/agent/authority/chat' : '/agent/citizen/chat', { query: question, latitude: options.point?.latitude ?? city.latitude, longitude: options.point?.longitude ?? city.longitude, ...(hindi ? { language: 'hi' } : {}), ...(staff ? {} : { precise: Boolean(options.point) }), recent: messages.filter((item) => item.from === 'me').slice(-4).map((item) => item.asked || item.text) }, { timeoutMs: 40000 });
        reply = { text: staff ? data.response : withMetroTime(data.response, question, city.id, data.language === 'hi'), source: data.data_mode_label, suggestions: data.suggestions, completeWith: data.complete_with, needsPlace: data.needs_place, language: data.language, question };
      }
    } catch (err) { reply = { text: err.status === 429 ? err.message : 'I couldn’t reach our server. Please try again in a minute.' }; }
    setMessages((old) => [...old, { from: 'app', ...reply }]); setBusy(false);
  }
  async function askFromHere(item) {
    setBusy(true);
    let point;
    try { point = await locateMe(); } catch (err) { setMessages((old) => [...old, { from: 'app', text: err.message, completeWith: item.completeWith, language: item.language }]); return; } finally { setBusy(false); }
    ask(language === 'HI' ? 'मेरी लोकेशन' : 'My location', { query: item.question, point, language: item.language });
  }
  async function file(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const place = await findPlace(report.place, city);
      const result = await api.post('/agent/incidents', { incident_type: report.type, location_name: place.label, description: report.text.trim().length >= 5 ? report.text.trim() : TYPES.find(([id]) => id === report.type)[1].padEnd(5, '.'), latitude: place.latitude, longitude: place.longitude, severity: report.type === 'accident' ? 'high' : report.severity });
      setFiled(result.reference_id); setReport({ ...report, place: '', text: '' });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function track(event) {
    event.preventDefault(); setError(''); setTracked(null); setBusy(true);
    try { setTracked(await api.get(`/agent/incidents/${encodeURIComponent(trackId.trim())}`, { timeoutMs: 12000 })); }
    catch (err) { setError(err.status === 404 ? 'No report has that number. Please check it.' : err.message); } finally { setBusy(false); }
  }

  if (!open) return <button ref={launcher} type="button" className={`us-chat-open ${tucked ? 'is-tucked' : ''}`} onClick={() => setOpen(true)} aria-label={staff ? 'Open the assistant' : 'Ask for help or report a road problem'}><MessageCircle size={22}/><span>{staff ? 'Ask' : 'Ask or report'}</span></button>;
  return <section className="us-chat" role="dialog" aria-label="Assistant">
    <header><b>{staff ? 'Operations assistant' : 'UrbanSaarthi help'}</b><button type="button" aria-label="Close" onClick={() => setOpen(false)}><X size={20}/></button></header>
    {!staff && <nav>{[['chat', 'Ask'], ['report', 'Report a problem'], ['track', 'Track a report']].map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} className={tab === id ? 'on' : ''} onClick={() => { setTab(id); setError(''); }}>{label}</button>)}</nav>}
    {tab === 'chat' && <>
      <div className="us-chat-log" aria-live="polite">{messages.map((item, index) => <div key={index} className={item.from === 'me' ? 'us-mine' : 'us-theirs'}><Rich text={item.text}/>{item.source && <small>{item.source}</small>}{index === messages.length - 1 && !busy && (item.suggestions?.length > 0 || item.needsPlace) && <div className="us-chat-ideas is-inline">{item.suggestions?.map((idea) => <button key={idea.query} type="button" onClick={() => ask(idea.label, { query: idea.query, language: item.language })}>{idea.label}</button>)}{item.needsPlace && <button type="button" onClick={() => askFromHere(item)}><LocateFixed size={14}/>{item.language === 'hi' ? 'मेरी लोकेशन इस्तेमाल करें' : 'Use my location'}</button>}</div>}</div>)}{busy && <div className="us-theirs is-typing">Looking that up…</div>}
        {messages.length === 1 && <div className="us-chat-ideas">{ideas.map((idea) => <button key={idea} type="button" onClick={() => ask(idea)}>{idea}</button>)}</div>}<span ref={end}/></div>
      <form className="us-chat-input" onSubmit={(event) => { event.preventDefault(); ask(query); }}><input ref={input} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Type a question" aria-label="Your question" maxLength={400}/><button type="submit" className="primary" aria-label="Send" disabled={busy || query.trim().length < 2}><Send size={17}/></button></form>
    </>}
    {tab === 'report' && <div className="us-chat-body">{filed ? <div className="us-filed"><b>Report sent</b><p>Your report number is <strong>{filed}</strong>. Keep it to check what happens next.</p><button type="button" className="primary" onClick={() => { setTrackId(filed); setFiled(''); setTab('track'); }}>Track this report</button><button type="button" className="utility" onClick={() => setFiled('')}>Report another</button></div> : <form onSubmit={file}>
      <p className="us-emergency"><Phone size={16}/><span>Is someone hurt? Call <a href="tel:112">112</a> first. This form does not reach the police or an ambulance.</span></p>
      <div className="us-field"><label htmlFor="report-type">What is wrong?</label><select id="report-type" value={report.type} onChange={(event) => setReport({ ...report, type: event.target.value })}>{TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></div>
      <PlaceField label="Where?" value={report.place} onChange={(place) => setReport({ ...report, place })} placeholder={`Landmark or road in ${city.name}`}/>
      <div className="us-field"><label htmlFor="report-severity">How bad is it?</label><select id="report-severity" value={report.severity} onChange={(event) => setReport({ ...report, severity: event.target.value })}>{SEVERITY.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></div>
      <div className="us-field"><label htmlFor="report-text">Details (optional)</label><textarea id="report-text" rows={3} maxLength={900} value={report.text} onChange={(event) => setReport({ ...report, text: event.target.value })} placeholder="Please don’t include names or phone numbers"/></div>
      {error && <p className="us-login-error" role="alert">{error}</p>}
      <button className="primary us-big" type="submit" disabled={busy || report.place.trim().length < 2}>{busy ? 'Sending…' : 'Send report'}</button>
    </form>}</div>}
    {tab === 'track' && <div className="us-chat-body"><form onSubmit={track}><div className="us-field"><label htmlFor="track-id">Report number</label><input id="track-id" value={trackId} onChange={(event) => setTrackId(event.target.value.toUpperCase())} placeholder="INC-2026-ABC123" autoComplete="off"/></div>{error && <p className="us-login-error" role="alert">{error}</p>}<button className="primary us-big" type="submit" disabled={busy || trackId.trim().length < 6}>Check status</button></form>
      {tracked && <div className="us-tracked"><small>{tracked.reference_id} · {formatDateTime(tracked.reported_at)}</small><b>{STATUS[tracked.status] || tracked.status}</b><p>{tracked.title}</p>{tracked.resolution_note && <p>City team: {tracked.resolution_note}</p>}</div>}</div>}
    {staff && <footer><Link to="/authority/alerts" onClick={() => setOpen(false)}>Open citizen reports</Link></footer>}
  </section>;
}
