// Only /signup/register opens the welcome tour. A restored or returning session
// has no pending invitation, even on a brand new phone.
const key = 'studio99.tour.registration';
let pending: number | undefined;

export function startEmployeeTour(id: number) {
  pending = id;
  try { sessionStorage.setItem(key, String(id)); } catch { /* Memory covers client navigation. */ }
}

export function needsEmployeeTour(id: number) {
  if (pending === id) return true;
  try { return sessionStorage.getItem(key) === String(id); } catch { return false; }
}

export function finishEmployeeTour() {
  pending = undefined;
  try { sessionStorage.removeItem(key); } catch { /* The current gate still closes. */ }
}
