// Who is using this browser: a random visitor ID (keeps trips private to this device)
// and, for city staff, a sign-in token that lasts until the tab is closed.
const VISITOR_KEY = 'us_visitor_id';
const TOKEN_KEY = 'us_authority_token';
let memoryVisitor = null;

function randomId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function visitorId() {
  try {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id) { id = randomId(); localStorage.setItem(VISITOR_KEY, id); }
    return id;
  } catch { return (memoryVisitor ||= randomId()); }
}

export function readToken() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    if (saved?.token && saved.expiresAt > Date.now()) return saved.token;
    if (saved) sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* private mode: stay signed out */ }
  return null;
}

export function saveToken(token, expiresInSeconds) {
  try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt: Date.now() + expiresInSeconds * 1000 })); } catch { /* sign-in then lasts for this page only */ }
  window.dispatchEvent(new Event('urbansaarthi:access'));
}

export function clearToken() {
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* nothing stored */ }
  window.dispatchEvent(new Event('urbansaarthi:access'));
}

export function accessHeaders() {
  const token = readToken();
  return { 'X-Visitor-ID': visitorId(), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}
