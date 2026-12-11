import { useEffect, useState } from 'react';
import { api } from '../services/api/client.js';

// Shared, debounced location autocomplete for all citizen and operator forms.
// Suggestions are read-only; coordinate resolution remains in the submit flow.
export default function usePlaceSuggestions(query, { enabled = true, latitude, longitude, limit = 6 } = {}) {
  const [suggestions, setSuggestions] = useState([]);
  useEffect(() => {
    const value = String(query || '').trim();
    if (!enabled || value.length < 2) {
      setSuggestions([]);
      return undefined;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({ q: value, limit: String(limit) });
      if (Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))) {
        params.set('latitude', String(latitude));
        params.set('longitude', String(longitude));
      }
      try {
        const response = await api.get(`/routing/suggest?${params.toString()}`, { timeoutMs: 8500, fallbackGraceMs: 0 });
        if (active) setSuggestions(Array.isArray(response?.results) ? response.results.filter((item) => item?.label) : []);
      } catch {
        if (active) setSuggestions([]);
      }
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, enabled, latitude, longitude, limit]);
  return suggestions;
}
