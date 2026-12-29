/** A browser where the developer PIN was accepted (worker/developer.ts) sees the site behind the "new features" page. */
export const DEVELOPER_KEY = 'studio99.developer';
const LASTS_MS = 12 * 60 * 60 * 1000;

export function hasDeveloperAccess(): boolean {
  try { return Number(localStorage.getItem(DEVELOPER_KEY)) > Date.now(); } catch { return false; }
}

/** Remembers it on this browser for twelve hours. Throws when the browser keeps nothing. */
export function allowDeveloper() {
  localStorage.setItem(DEVELOPER_KEY, String(Date.now() + LASTS_MS));
}
