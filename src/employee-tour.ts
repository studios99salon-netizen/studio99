// A code sign-in starts a new tour. Restoring the same session or switching tabs does not.
// Keep this independent of the old device-wide flag so existing staff see the new scenes.
const key = (id: number) => `studio99.tour.pip.v2.${id}`;

export function startEmployeeTour(id: number) {
  try { localStorage.removeItem(key(id)); } catch { /* Use the gate's in-memory state. */ }
}

export function needsEmployeeTour(id: number) {
  try { return localStorage.getItem(key(id)) !== 'done'; } catch { return true; }
}

export function finishEmployeeTour(id: number) {
  try { localStorage.setItem(key(id), 'done'); } catch { /* The current gate still closes. */ }
}
