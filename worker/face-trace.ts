import type { Context } from 'hono';
import { log } from './observe';
import type { AppEnv } from './types';

const word = (value: unknown, max = 24) => (typeof value === 'string' && /^[\w-]+$/.test(value) ? value.slice(0, max) : null);
const text = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').slice(0, 160) : '');
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null);
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});

/**
 * Where an iPhone's face check got to (src/face-trace.ts), written to Workers Logs as event `face_trace`. Nothing is
 * stored in the database, and only the fields below are kept, so a photo or face data can never end up in the logs.
 */
export async function faceTrace(c: Context<AppEnv>) {
  const body = record(await c.req.json().catch(() => null));
  const engine = record(body.engine);
  const steps = Object.entries(record(body.steps)).slice(0, 10).flatMap(([step, ms]) => (word(step) ? [[step.slice(0, 24), count(ms)]] : []));
  const state = word(body.state);
  log(state === 'failed' || state === 'slow' ? 'warn' : 'info', 'face_trace', {
    userId: c.get('user').id,
    // Safari freezes the "iPhone OS" number at 18_7; its own version follows the real iOS version.
    ios: /Version\/([\d.]+)/.exec(c.req.header('User-Agent') ?? '')?.[1] ?? null,
    trace: word(body.id), purpose: word(body.purpose), state, step: word(body.step), ms: count(body.ms),
    steps: Object.fromEntries(steps), reason: text(body.reason), tracker: word(body.tracker),
    engineReady: engine.ready === true, backend: word(engine.backend), restarts: count(engine.restarts), loadMs: count(engine.loadMs),
    files: `${count(engine.filesReady) ?? 0}/${count(engine.filesTotal) ?? 0}`, problem: text(engine.problem),
  });
  return c.json({ ok: true });
}
