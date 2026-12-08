export const formatTime = (ms: number, timeZone?: string) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false, timeZone });

export const formatJournalTime = (ms: number, timeZone: string) => new Date(ms).toLocaleString([], {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hour12: false, timeZone, timeZoneName: 'shortOffset',
});

/** Shift and task times are stored as 24-hour "HH:MM", which is how the app shows times. */
export function formatClock(hhmm: string): string {
  return hhmm;
}

export const formatDate = (ymd: string) =>
  new Date(`${ymd}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—';
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

export function formatDay(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00`);
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })}, ${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}`;
}
