import { useId } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import usePlaceSuggestions from '../../hooks/usePlaceSuggestions.js';
import { shortPlace } from '../../services/places.js';

/** A text box for a place name, with suggestions near the chosen city. */
export default function PlaceField({ label, value, onChange, placeholder, extra = [], children }) {
  const id = useId();
  const { city } = useApp();
  const suggestions = usePlaceSuggestions(value, { latitude: city.latitude, longitude: city.longitude });
  const names = [...new Set([...extra, ...suggestions.map((item) => shortPlace(item.label))])].filter(Boolean);
  return <div className="us-place"><label htmlFor={id}>{label}</label><div className="us-place-row"><input id={id} list={`${id}-list`} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" maxLength={180}/>{children}</div><datalist id={`${id}-list`}>{names.map((name) => <option key={name} value={name}/>)}</datalist></div>;
}
