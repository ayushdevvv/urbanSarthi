// One place for dates and numbers, so every page writes them the same way (27 Dec, 4:05 pm).
// The server stores times in UTC. Some databases drop the zone, and a browser would then read it as local time.
const withZone = (value) => (typeof value === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(value) ? `${value.replace(' ', 'T')}Z` : value);
const asDate = (value) => { const date = value ? new Date(withZone(value)) : null; return date && !Number.isNaN(date.getTime()) ? date : null; };

export const formatTime = (value) => asDate(value)?.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }) || '—';
/** To the second: 4:05:09 pm. */
export const formatExactTime = (value) => asDate(value)?.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }) || '—';
export const formatDate = (value) => {
  const date = asDate(value);
  if (!date) return '—';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
};
export const formatDateTime = (value) => (asDate(value) ? `${formatDate(value)}, ${formatTime(value)}` : '—');

export function formatAgo(value) {
  const date = asDate(value);
  if (!date) return 'time not known';
  const seconds = Math.max(0, (Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return formatDate(value);
}

export const formatNumber = (value, digits = 0) => (value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('en-IN', { maximumFractionDigits: digits }));
export const formatDistance = (metres) => (metres == null || !Number.isFinite(Number(metres)) ? '—' : metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`);
export const formatDuration = (seconds) => {
  if (seconds == null || !Number.isFinite(Number(seconds))) return '—';
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};
export const formatCo2 = (grams) => (grams == null || !Number.isFinite(Number(grams)) ? '—' : grams < 1000 ? `${Math.round(grams)} g` : `${(grams / 1000).toFixed(1)} kg`);
/** "−31%" / "+8%" / "no change", with a real minus sign. */
export const formatChange = (percent) => (percent == null || !Number.isFinite(Number(percent)) ? '—' : Math.abs(percent) < 1 ? 'no change' : `${percent > 0 ? '+' : '−'}${Math.abs(percent).toFixed(0)}%`);

/** "Arrive 2:22 pm", with the day when it is not today. */
export function formatArrival(time, now = Date.now()) {
  const day = (value) => new Date(new Date(value).toDateString()).getTime();
  const days = Math.round((day(time) - day(now)) / 86400000);
  return `Arrive ${days === 1 ? 'tomorrow, ' : days > 1 ? `${new Date(time).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ` : ''}${formatTime(time)}`;
}

/** City notices that still matter: not past their end date, or posted in the last two weeks if they have none. */
export const currentNotices = (alerts) => (Array.isArray(alerts) ? alerts : []).filter((item) => {
  if (item.category === 'incident' || item.status !== 'active') return false;
  const end = asDate(item.ends_at || item.expires_at);
  return end ? end > new Date() : Date.now() - (asDate(item.starts_at || item.created_at) || 0) < 14 * 86400000;
});
