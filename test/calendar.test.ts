import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { closedReason, monthDays, rulesOn, validateCalendar, withPeriod, type WorkCalendar } from '../worker/calendar';
import { hashPassword } from '../worker/crypto';
import { app } from '../worker/index';
import { DEFAULT_RULES, zonedEpoch } from '../worker/rules';
import { forgetPolicy } from '../worker/settings';
import { db, insertAttendance, insertUser, resetDb } from './db';

const TZ = 'Asia/Kolkata';
const call = (path: string, init: RequestInit = {}, token?: string) => {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  headers.set('CF-Connecting-IP', `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`);
  return app.request(path, { ...init, headers }, env);
};
const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;
const at = (date: string, hhmm: string) => zonedEpoch(date, hhmm, TZ);

describe('work calendar engine', () => {
  const cal: WorkCalendar = { weeklyOff: [2], holidays: [{ date: '2026-11-08', name: 'Diwali' }] };

  it('knows weekly days off and holidays', () => {
    expect(closedReason('2026-11-03', cal)).toBe('Weekly day off (Tuesday)');
    expect(closedReason('2026-11-08', cal)).toBe('Diwali');
    expect(closedReason('2026-11-09', cal)).toBeNull();
  });

  it('rejects a bad calendar', () => {
    expect(() => validateCalendar({ weeklyOff: [7] })).toThrow();
    expect(() => validateCalendar({ weeklyOff: [0, 1, 2, 3, 4, 5, 6] })).toThrow();
    expect(() => validateCalendar({ holidays: [{ date: '2026-02-30', name: 'X' }] })).toThrow();
    expect(() => validateCalendar({ holidays: [{ date: '2026-03-01', name: 'A' }, { date: '2026-03-01', name: 'B' }] })).toThrow();
    expect(validateCalendar({ weeklyOff: [3, 1, 1], holidays: [{ date: '2026-03-02', name: ' Holi ' }] })).toEqual({ weeklyOff: [1, 3], holidays: [{ date: '2026-03-02', name: 'Holi' }] });
  });

  it('keeps old rules on the days before a change', () => {
    const late = { ...DEFAULT_RULES, shiftStart: '11:00' };
    const history = withPeriod([], DEFAULT_RULES, '2026-11-15', late);
    expect(rulesOn('2026-11-14', late, history).shiftStart).toBe('10:00');
    expect(rulesOn('2026-11-15', late, history).shiftStart).toBe('11:00');
    expect(rulesOn('2026-11-14', late, []).shiftStart).toBe('11:00'); // no history: the current rules
    // A second change on an earlier day replaces the periods after it.
    const fixed = withPeriod(history, late, '2026-11-10', { ...DEFAULT_RULES, shiftStart: '09:30' });
    expect(fixed.map((p) => p.from)).toEqual(['0000-01-01', '2026-11-10']);
  });

  it('breaks a month into present, absent, leave and days off, from the joining date to today', () => {
    const m = monthDays('2026-11', '2026-11-12', cal, {
      start: '2026-11-02',
      present: new Set(['2026-11-02', '2026-11-03', '2026-11-05']), // came in on Tuesday the 3rd, a day off
      away: new Map([['2026-11-06', 'leave'], ['2026-11-07', 'remote']]),
    });
    const kind = (d: string) => m.days.find((x) => x.date === d)!.kind;
    expect(kind('2026-11-01')).toBe('not-started');
    expect(kind('2026-11-03')).toBe('present');
    expect(kind('2026-11-04')).toBe('absent');
    expect(kind('2026-11-08')).toBe('off');
    expect(kind('2026-11-10')).toBe('off');
    expect(kind('2026-11-12')).toBe('pending'); // today, not in yet: not an absence
    expect(kind('2026-11-13')).toBe('upcoming');
    expect(m.days).toHaveLength(30);
    // Working days 2–11 without Tue 3, Sun 8 (Diwali) and Tue 10: 7 days; today (the 12th) isn't over yet.
    expect(m).toMatchObject({ workingDays: 7, presentDays: 3, leaveDays: 1, remoteDays: 1, offDays: 2, absentDays: 3 });
  });
});

describe('looking back at any date', () => {
  let admin = '';
  let staffId = 0;
  beforeEach(async () => {
    await resetDb();
    forgetPolicy();
    const p = await hashPassword('pass-12345');
    const adminId = await insertUser({ email: 'boss@studio99.test', hash: p.hash, salt: p.salt, role: 'admin', name: 'Boss' });
    staffId = await insertUser({ email: 'asha@studio99.test', hash: p.hash, salt: p.salt, name: 'Asha' });
    // Both accounts exist since 1 October 2026.
    await db().users.updateMany({ _id: { $in: [adminId, staffId] } }, { $set: { created_at: at('2026-10-01', '09:00') } });
    const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'boss@studio99.test', password: 'pass-12345' }) });
    admin = ((await res.json()) as { token: string }).token;
  });
  const day = (date: string) => json<{
    closed: string | null; rules: { shiftStart: string }; absent: { name: string }[]; dayOff: { name: string }[];
    present: { user: { name: string }; record: { status: { late: boolean; lateMinutes: number } } }[];
  }>(call(`/api/admin/attendance?date=${date}`, {}, admin));
  const settings = (body: object) => call('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) }, admin);

  it('judges a past day by the rules of that day, after the shift changes', async () => {
    await insertAttendance({ userId: staffId, date: '2026-11-02', checkedInAt: at('2026-11-02', '10:45') });
    expect((await day('2026-11-02')).present[0].record.status).toMatchObject({ late: true, lateMinutes: 45 });

    // The shift moves to 11:00 from 1 December: 2 November still reads 45 minutes late.
    expect((await settings({ rules: { shiftStart: '11:00', shiftEnd: '20:00' }, effectiveFrom: '2026-12-01' })).status).toBe(200);
    forgetPolicy();
    const before = await day('2026-11-02');
    expect(before.rules.shiftStart).toBe('10:00');
    expect(before.present[0].record.status).toMatchObject({ late: true, lateMinutes: 45 });
    expect((await day('2026-12-01')).rules.shiftStart).toBe('11:00');

    // Fixing a mistake from 1 November on re-reads 2 November with the new start.
    expect((await settings({ rules: { shiftStart: '11:00', shiftEnd: '20:00' }, effectiveFrom: '2026-11-01' })).status).toBe(200);
    forgetPolicy();
    expect((await day('2026-11-02')).present[0].record.status).toMatchObject({ late: false });
    expect((await settings({ rules: { shiftStart: '11:00' }, effectiveFrom: '2099-01-01' })).status).toBe(400);
    const s = await json<{ rulesHistory: { from: string }[] }>(call('/api/admin/settings', {}, admin));
    expect(s.rulesHistory.map((p) => p.from)).toEqual(['2026-11-01', '0000-01-01']);
  });

  it('counts nobody absent on a weekly day off or a holiday', async () => {
    expect((await settings({ calendar: { weeklyOff: [2], holidays: [{ date: '2026-11-08', name: 'Diwali' }] } })).status).toBe(200);
    forgetPolicy();
    const tuesday = await day('2026-11-03');
    expect(tuesday.closed).toBe('Weekly day off (Tuesday)');
    expect(tuesday.absent).toEqual([]);
    expect(tuesday.dayOff.map((p) => p.name).sort()).toEqual(['Asha', 'Boss']);
    expect((await day('2026-11-08')).closed).toBe('Diwali');
    const monday = await day('2026-11-02');
    expect(monday.closed).toBeNull();
    expect(monday.absent.map((p) => p.name).sort()).toEqual(['Asha', 'Boss']);
    expect((await settings({ calendar: { weeklyOff: [9] } })).status).toBe(400);
  });

  it('lists only the people who were on the team that day', async () => {
    const p = await hashPassword('pass-12345');
    const newId = await insertUser({ email: 'new@studio99.test', hash: p.hash, salt: p.salt, name: 'Newcomer' });
    await db().users.updateOne({ _id: newId }, { $set: { created_at: at('2026-11-20', '09:00') } });
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ joinedOn: '2026-11-05' }) }, admin)).status).toBe(200);
    // Asha leaves on 25 November (access removed then).
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }, admin)).status).toBe(200);
    await db().users.updateOne({ _id: staffId }, { $set: { deactivated_at: at('2026-11-25', '18:00') } });

    expect((await day('2026-11-02')).absent.map((x) => x.name)).toEqual(['Boss']); // Asha joined on the 5th
    expect((await day('2026-11-10')).absent.map((x) => x.name).sort()).toEqual(['Asha', 'Boss']);
    expect((await day('2026-11-21')).absent.map((x) => x.name).sort()).toEqual(['Asha', 'Boss', 'Newcomer']);
    expect((await day('2026-11-26')).absent.map((x) => x.name).sort()).toEqual(['Boss', 'Newcomer']);
  });

  it('shows an employee’s month day by day, with absences and leave', async () => {
    expect((await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ calendar: { weeklyOff: [0], holidays: [] } }) }, admin)).status).toBe(200);
    forgetPolicy();
    await insertAttendance({ userId: staffId, date: '2026-11-02', checkedInAt: at('2026-11-02', '10:00') });
    await db().requests.insertOne({
      _id: 900, id: 900, user_id: staffId, type: 'leave', start_date: '2026-11-03', end_date: '2026-11-04', reason: 'Wedding',
      status: 'approved', review_note: null, reviewed_by: null, reviewed_at: null, created_at: at('2026-10-20', '10:00'),
    } as never);
    const p = await json<{ attendance: { days: { date: string; kind: string }[]; workingDays: number; absentDays: number; leaveDays: number; offDays: number } }>(
      call(`/api/admin/employees/${staffId}?month=2026-11`, {}, admin));
    expect(p.attendance.days).toHaveLength(30);
    expect(p.attendance.days.slice(0, 5).map((d) => d.kind)).toEqual(['off', 'present', 'leave', 'leave', 'absent']);
    // November 2026 has 30 days and 5 Sundays.
    expect(p.attendance).toMatchObject({ workingDays: 25, leaveDays: 2, offDays: 5, absentDays: 22 });
  });

  it('finds everything that happened on one date', async () => {
    expect((await call(`/api/admin/users/${staffId}`, { method: 'PATCH', body: JSON.stringify({ jobTitle: 'Stylist' }) }, admin)).status).toBe(200);
    const old = await db().audit_log.findOne({ action: 'user.update' });
    await db().audit_log.updateOne({ _id: old!._id }, { $set: { at: at('2026-11-02', '12:00') } });
    const onDay = await json<{ entries: { action: string }[] }>(call('/api/admin/audit?day=2026-11-02', {}, admin));
    expect(onDay.entries.map((e) => e.action)).toEqual(['user.update']);
    expect((await json<{ entries: unknown[] }>(call('/api/admin/audit?day=2026-11-03', {}, admin))).entries).toEqual([]);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    const changes = await json<{ changes: { collection: string }[] }>(call(`/api/admin/history?day=${today}`, {}, admin));
    expect(changes.changes.some((c) => c.collection === 'users')).toBe(true);
    expect((await json<{ changes: unknown[] }>(call('/api/admin/history?day=2026-11-02', {}, admin))).changes).toEqual([]);
  });
});
