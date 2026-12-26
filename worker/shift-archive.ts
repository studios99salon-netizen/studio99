import type { Context } from 'hono';
import type { AppEnv } from './types';
import { withDatabase } from './mongo';
import { neon } from '@neondatabase/serverless';
import { database, type Database } from './db';
import type { AttendanceRow } from './attendance';

type Shift = Pick<AttendanceRow, 'id' | 'user_id' | 'date' | 'checked_in_at' | 'checked_out_at'>;
type Action = 'in' | 'out' | 'manual' | 'correction';

// Explicit allowlist. Never spread the original record, which contains photo references and GPS.
export function shiftEvent(action: Action, actor: number, row: Shift, before?: Shift) {
  return {
    _id: crypto.randomUUID(), shift: row.id, employee: row.user_id, date: row.date,
    action, actor, recorded: Date.now(), start: row.checked_in_at, end: row.checked_out_at,
    oldStart: before?.checked_in_at ?? null, oldEnd: before?.checked_out_at ?? null,
  };
}
type Event = ReturnType<typeof shiftEvent>;
const queue = (db: Database) => db.collection<Event>('shift_delivery');

// Call only inside the transaction that saves the associated punch or correction.
export const enqueueShift = (db: Database, event: Event) => queue(db).insertOne(event);

export async function archiveShifts(url: string, events: Event[]) {
  if (new URL(url).pathname !== '/studio99_onboarding') throw new Error('Wrong attendance archive');
  const sql = neon(url, { fetchOptions: { signal: AbortSignal.timeout(5000) } });
  await sql`INSERT INTO public.attendance_events
    (event_id,shift_id,employee_id,shift_date,action,clock_in,clock_out,recorded_at,changed_by,previous_in,previous_out)
    SELECT "_id",shift,employee,date,action,to_timestamp(start_at),to_timestamp(end_at),
           to_timestamp(recorded / 1000.0),actor,to_timestamp(previous_in),to_timestamp(previous_out)
    FROM jsonb_to_recordset(${JSON.stringify(events.map(e => ({
      _id: e._id, shift: e.shift, employee: e.employee, date: e.date, action: e.action,
      start_at: e.start, end_at: e.end, recorded: e.recorded, actor: e.actor,
      previous_in: e.oldStart, previous_out: e.oldEnd,
    })))}::jsonb) AS t("_id" uuid,shift bigint,employee bigint,date date,action text,
      start_at bigint,end_at bigint,recorded bigint,actor bigint,previous_in bigint,previous_out bigint)
    ON CONFLICT DO NOTHING`;
}

// Never remove a queued event until Neon acknowledges it. Concurrent retries
// use the same event ID, so a late delivery never overwrites a correction.
export async function deliverShifts(env: Env, event?: Event) {
  const url = (env as Env & { ONBOARDING_DATABASE_URL?: string }).ONBOARDING_DATABASE_URL;
  if (!url || env.MONGODB_DB !== 'studio99') return;
  try {
    const pending = queue(database(env));
    for (let i = 0; i < (event ? 1 : 10); i++) {
      const batch = event ? [event] : await pending.find({}, { sort: { recorded: 1 }, limit: 100 });
      if (!batch.length) break;
      await archiveShifts(url, batch);
      await pending.deleteMany({ _id: { $in: batch.map(e => e._id) } });
      if (batch.length < 100) break;
    }
  } catch {
    console.error('attendance.archive_pending');
  }
}

// The request's database connection closes when the response returns.
// Use a separate scope so Neon latency never delays the employee's receipt.
export function scheduleShift(c: Context<AppEnv>, event: Event) {
  const env = c.env;
  if (env.MONGODB_DB !== 'studio99') return;
  try {
    c.executionCtx.waitUntil(withDatabase(env, () => deliverShifts(env, event))
      .catch(() => console.error('attendance.archive_pending')));
  } catch {
    // The committed queue entry remains available to maintenance.
    console.error('attendance.archive_pending');
  }
}
