import { apiFetch } from './api';
import { landmarkerInfo } from './face';
import { engineInfo } from './face-engine';
import { iosMode } from './phone-app';

/**
 * Tells the owner's logs where an iPhone's face check got to, so a phone that gets stuck can be found even when the
 * check never finishes. Only steps, timings and error text are sent: never a photo, face data or a location.
 */
export type TraceStep = 'camera' | 'ready' | 'center' | 'turn-1' | 'turn-2' | 'blink' | 'final' | 'checking' | 'done';
export type TraceState = 'opened' | 'checking' | 'slow' | 'done' | 'failed' | 'closed';

/** While a check is still going after this long, it reports again, so the last line shows where it stopped. */
const SLOW_MS = 15_000;

export function traceFace(purpose: 'enroll' | 'in' | 'out') {
  const id = Math.random().toString(36).slice(2, 10);
  const opened = performance.now();
  const steps: Partial<Record<TraceStep, number>> = {};
  let step: TraceStep = 'camera';
  let slow = 0;
  let over = false;

  const send = (state: TraceState, reason = '') => {
    if (!iosMode()) return;
    const { filesReady, filesTotal, ready, backend, restarts, loadMs, problem } = engineInfo;
    const body = JSON.stringify({
      id, purpose, state, step, ms: Math.round(performance.now() - opened), steps, reason: reason.slice(0, 160),
      tracker: landmarkerInfo.delegate, engine: { ready, backend, restarts, loadMs, filesReady, filesTotal, problem },
    });
    void apiFetch('/api/attendance/face-trace', { method: 'POST', body, keepalive: true }).catch(() => {});
  };
  const timer = window.setInterval(() => { if (++slow <= 8) send('slow'); }, SLOW_MS);

  send('opened');
  return {
    /** Records when a step began, in milliseconds since the camera screen opened. */
    at(next: TraceStep) {
      step = next;
      steps[next] = Math.round(performance.now() - opened);
      if (next === 'checking') send('checking');
    },
    failed(reason: string) { send('failed', reason); },
    done() { over = true; window.clearInterval(timer); this.at('done'); send('done'); },
    closed() { window.clearInterval(timer); if (!over) send('closed'); over = true; },
  };
}
