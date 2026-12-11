// The owner's full view of one employee: who they are, the month's pay, targets and attendance, their goals,
// requests and tasks, and where they are signed in. Admins only, since it shows pay.
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { accessLevel, requireCap } from './access';
import { idParam, presentRecord, withSiteNames } from './attendance';
import { requireAuth } from './auth';
import { ageOn, onePay } from './compensation';
import { database, nowSeconds, presentConsent } from './db';
import { activeFaceModel } from './face-scan';
import { dateInTimezone } from './geo';
import { listGoals } from './goals';
import { presentDetails } from './employee-details';
import { mailboxState } from './mail';
import { getPolicy } from './settings';
import { personMonth } from './calendar-data';
import { listTasks, presentRequest, presentTask } from './work';
import type { AppEnv } from './types';

export const employeeProfile = new Hono<AppEnv>();

employeeProfile.get('/employees/:id', requireAuth, requireCap('compensation.manage'), async (c) => {
  const id = idParam(c.req.param('id'));
  const policy = await getPolicy(c.env);
  const today = dateInTimezone(new Date(), policy.timezone);
  const month = c.req.query('month') ?? today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.startsWith('0000')) throw new HTTPException(400, { message: 'Choose a valid month' });
  const db = database(c.env);
  const u = await db.users.findOne({ _id: id });
  if (!u) throw new HTTPException(404, { message: 'Employee not found' });

  const now = nowSeconds();
  const [sites, face, pay, days, requests, sessions] = await db.batch([
    db.sites.find({}),
    db.attendance_faces.findOne({ _id: id }),
    db.employee_pay.findOne({ _id: `${id}:${month}` }),
    db.attendance.find({ user_id: id, date: { $gte: `${month}-01`, $lte: `${month}-31` } }, { sort: { date: -1 } }),
    db.requests.find({ user_id: id }, { sort: { created_at: -1, _id: -1 }, limit: 50 }),
    db.sessions.find({ user_id: id, expires_at: { $gt: now } }, { limit: 100 }),
  ]);
  const [{ goals }, tasks, records, calendarMonth] = await Promise.all([
    listGoals(db, id), listTasks(db, { assignee_id: id }, 100), withSiteNames(db, days),
    personMonth(db, u, month, today, policy),
  ]);
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const attendance = records.map((r) => presentRecord(r, policy, now));
  const managed = u.managed_site_ids ?? [];

  // The dashboard reads this as EmployeeProfile (src/employee-profile.ts).
  const profile = {
    month, today, timezone: policy.timezone,
    employee: {
      id: u.id, name: u.name, email: u.email, username: u.username ?? null, phone: u.phone ?? '', role: u.role, access: accessLevel(u.role, managed),
      active: !!u.active, hasPassword: !!u.password_hash, createdAt: u.created_at * 1000,
      siteId: u.site_id, branch: u.site_id === null ? null : siteName.get(u.site_id) ?? null,
      managedSiteIds: managed, managedBranches: managed.map((s) => siteName.get(s)).filter((n): n is string => !!n),
      dateOfBirth: u.date_of_birth ?? null, age: ageOn(u, today),
      faceEnrolled: face?.model === activeFaceModel(c.env),
      facePhoto: face?.model === activeFaceModel(c.env) && !!face?.photo_key,
      faceEnrolledAt: face?.enrolled_at ? face.enrolled_at * 1000 : null,
      consent: presentConsent(u.consent), mailbox: mailboxState(c.env, u),
      details: presentDetails(u),
    },
    compensation: await onePay(db, policy, u, pay),
    attendance: {
      records: attendance,
      daysPresent: attendance.length,
      lateDays: attendance.filter((r) => r.status.late).length,
      workMinutes: attendance.reduce((n, r) => n + (r.workMinutes ?? 0), 0),
      manualDays: attendance.filter((r) => r.manual).length,
      // Every day of the month: present, absent, on leave, working from home, day off, before they joined, or ahead.
      days: calendarMonth.days,
      workingDays: calendarMonth.workingDays, absentDays: calendarMonth.absentDays, leaveDays: calendarMonth.leaveDays,
      remoteDays: calendarMonth.remoteDays, offDays: calendarMonth.offDays,
    },
    goals,
    requests: requests.map(presentRequest),
    tasks: tasks.map(presentTask),
    devices: sessions.map((s) => ({
      device: s.device ?? null, platform: s.platform ?? null, appVersion: s.app_version ?? null,
      place: [s.city, s.region ?? s.country].filter(Boolean).join(', ') || null,
      signedInAt: s.created_at ? s.created_at * 1000 : null, lastSeenAt: s.last_seen_at ? s.last_seen_at * 1000 : null,
    })).sort((a, b) => (b.lastSeenAt ?? b.signedInAt ?? 0) - (a.lastSeenAt ?? a.signedInAt ?? 0)),
  };
  c.header('Cache-Control', 'no-store');
  return c.json(profile);
});
