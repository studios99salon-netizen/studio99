// Sample data for the /preview screens only; the signed-in app always uses the live API.
import type { RequestCounts, Task, WorkRequest } from './api';
import type { DeviceSessions } from './device';

const referenceTasks = [
  { id: 1, icon: 'laptop' as const, title: 'New Year Brand Campaign Meeting', status: 'Backlog', tone: 'neutral', time: '10.00 - 11.00', comments: 0, notes: 0, people: 3 },
  { id: 2, icon: 'doc' as const, title: 'Meet New Client (Culture Dream)', status: 'On Progress', time: '09.00 - 10.00', comments: 23, notes: 3, people: 5 },
  { id: 3, icon: 'doc' as const, title: 'Create Moodboard for CityNeo Brand', status: 'On Progress', time: '09.00 - 10.00', comments: 12, notes: 6, people: 3 },
  { id: 4, icon: 'laptop' as const, title: 'Luminous Kick-Off Meeting', status: 'On hold', tone: 'red', time: '13.00 - 14.00', comments: 8, notes: 2, people: 4 },
];

export const previewUser = { id: 0, name: 'Rachel Kim', email: 'rachel@studio99.example', role: 'staff' as const };
export interface PreviewLogRow { id: number; date: string; clockIn: string; clockOut: string; workHours: string }
export const previewAttendance: PreviewLogRow[] = [
  { id: -1, date: '2026-01-23', clockIn: '09:00', clockOut: '18:17', workHours: '8h17m' },
  { id: -2, date: '2026-01-22', clockIn: '08:25', clockOut: '18:25', workHours: '9h' },
  { id: -3, date: '2026-01-21', clockIn: '08:25', clockOut: '18:25', workHours: '9h' },
  { id: -4, date: '2026-01-20', clockIn: '08:25', clockOut: '18:25', workHours: '9h' },
  { id: -5, date: '2026-01-19', clockIn: '08:25', clockOut: '18:25', workHours: '9h' },
  { id: -6, date: '2026-01-12', clockIn: '08:25', clockOut: '18:25', workHours: '9h' },
];

// Shaped like the live API so the sample pages reuse the real components.
export const previewTasks: Task[] = referenceTasks.map((t) => ({
  id: -t.id, title: t.title, description: '', dueDate: '2026-01-26',
  status: t.status === 'Backlog' ? 'backlog' : t.status === 'On hold' ? 'on_hold' : 'in_progress',
  startTime: t.time.split(' - ')[0].replace('.', ':'), endTime: t.time.split(' - ')[1].replace('.', ':'),
  assignee: { id: 0, name: 'Rachel Kim' }, createdAt: 0, updatedAt: 0,
}));
const previewRequest = {
  userId: previewUser.id, endDate: '2026-01-26', startDate: '2026-01-26',
  reviewNote: null, reviewedAt: null, createdAt: Date.UTC(2026, 0, 23),
};

export const previewRequestList: WorkRequest[] = [
  { ...previewRequest, id: -1, type: 'leave', status: 'pending', reason: 'Personal appointment.' },
  { ...previewRequest, id: -2, type: 'remote', status: 'approved', reason: 'Working remotely on the campaign deck.', reviewNote: 'Approved for the day.' },
  { ...previewRequest, id: -3, type: 'late', status: 'declined', reason: 'Requested a later start.', reviewNote: 'Please join the scheduled client meeting.' },
];

export const previewRequestCounts = previewRequestList.reduce<RequestCounts>((counts, request) => {
  counts[request.status]++;
  return counts;
}, { pending: 0, approved: 0, declined: 0 });

export const previewBranch = 'Indiranagar';
const HOUR = 3_600_000;
/** Times are relative to now, so call this on the client only (a prerendered copy would carry the build's clock). */
export const previewDevices = (now = Date.now()): DeviceSessions => ({
  latest: { build: 16, version: '1.16' },
  sessions: [
    { id: 'preview-phone', current: true, device: 'realme 11 Pro+', platform: 'android', appVersion: '1.16', appBuild: 16, city: 'Bengaluru', region: 'Karnataka', country: 'IN', signedInAt: now - 26 * 24 * HOUR, lastSeenAt: now },
    { id: 'preview-tablet', current: false, device: 'Galaxy Tab A8', platform: 'android', appVersion: '1.15', appBuild: 15, city: 'Bengaluru', region: 'Karnataka', country: 'IN', signedInAt: now - 12 * 24 * HOUR, lastSeenAt: now - 3 * HOUR },
    { id: 'preview-laptop', current: false, device: 'Chrome on Windows', platform: 'web', appVersion: null, appBuild: null, city: 'Mysuru', region: 'Karnataka', country: 'IN', signedInAt: now - 4 * 24 * HOUR, lastSeenAt: now - 2 * 24 * HOUR },
  ],
});
