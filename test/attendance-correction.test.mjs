import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { attendanceForDate, canEditAttendance } from '../src/attendance-actions.ts';

const { outputFiles: [rules] } = buildSync({
  entryPoints: [fileURLToPath(new URL('../worker/rules.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  write: false,
});
const { correctedAttendanceTimes } = await import(`data:text/javascript;base64,${Buffer.from(rules.contents).toString('base64')}`);

const zone = 'Asia/Kolkata';
const at = (local) => Date.parse(`2026-12-${local}:00+05:30`);
const overnight = { shiftStart: '22:00', shiftEnd: '06:00' };

test('keeps edits to an after-midnight clock-in and checkout on their calendar day', () => {
  const record = { date: '2026-12-01', checkedInAt: at('02T00:30'), checkedOutAt: at('02T05:45') };
  assert.deepEqual(correctedAttendanceTimes(record, { checkIn: '00:45', checkOut: '06:00' }, zone, overnight), {
    checkedInAt: at('02T00:45'), checkedOutAt: at('02T06:00'),
  });
  assert.deepEqual(correctedAttendanceTimes(record, { checkOut: '06:00' }, zone, overnight), {
    checkedInAt: record.checkedInAt, checkedOutAt: at('02T06:00'),
  });
});

test('moves an after-midnight arrival to the previous evening when corrected across midnight', () => {
  const record = { date: '2026-12-01', checkedInAt: at('02T00:30'), checkedOutAt: at('02T06:00') };
  assert.deepEqual(correctedAttendanceTimes(record, { checkIn: '23:30' }, zone, overnight), {
    checkedInAt: at('01T23:30'), checkedOutAt: record.checkedOutAt,
  });
  assert.deepEqual(correctedAttendanceTimes(record, { checkIn: '23:30', checkOut: '05:45' }, zone, overnight), {
    checkedInAt: at('01T23:30'), checkedOutAt: at('02T05:45'),
  });
});

test('keeps a manual morning shift on its stored date under overnight rules', () => {
  const record = { date: '2026-12-01', checkedInAt: at('01T00:30'), checkedOutAt: at('01T05:00') };
  assert.deepEqual(correctedAttendanceTimes(record, { checkIn: '00:45', checkOut: '05:15' }, zone, overnight), {
    checkedInAt: at('01T00:45'), checkedOutAt: at('01T05:15'),
  });
});

test('keeps historical after-midnight times anchored when the current shift no longer runs overnight', () => {
  const record = { date: '2026-12-01', checkedInAt: at('02T00:30'), checkedOutAt: at('02T05:00') };
  const dayShift = { shiftStart: '10:00', shiftEnd: '19:00' };
  assert.deepEqual(correctedAttendanceTimes(record, { checkIn: '00:45', checkOut: '05:15' }, zone, dayShift), {
    checkedInAt: at('02T00:45'), checkedOutAt: at('02T05:15'),
  });
});

test('keeps an open day-shift correction on the shift date even when tomorrow is nearer', () => {
  const record = { date: '2026-12-01', checkedInAt: at('01T21:00'), checkedOutAt: null };
  const dayShift = { shiftStart: '10:00', shiftEnd: '19:00' };
  assert.deepEqual(correctedAttendanceTimes(record, { checkIn: '08:00' }, zone, dayShift), {
    checkedInAt: at('01T08:00'), checkedOutAt: null,
  });
});

test('keeps an edited checkout after the clock-in', () => {
  const record = { date: '2026-12-01', checkedInAt: at('01T10:00'), checkedOutAt: at('01T18:00') };
  assert.deepEqual(correctedAttendanceTimes(record, { checkOut: '08:00' }, zone, overnight), {
    checkedInAt: record.checkedInAt, checkedOutAt: at('02T08:00'),
  });
});

test('keeps equal check-in and checkout on the same day for validation', () => {
  const record = { date: '2026-12-01', checkedInAt: at('01T22:30') + 5000, checkedOutAt: at('02T06:00') };
  assert.deepEqual(correctedAttendanceTimes(record, { checkOut: '22:30' }, zone, overnight), {
    checkedInAt: record.checkedInAt, checkedOutAt: record.checkedInAt,
  });
});

test('rolls a checkout earlier on the clock into the next day and preserves unchanged times', () => {
  const record = { date: '2026-12-01', checkedInAt: at('01T22:30') + 5000, checkedOutAt: null };
  assert.deepEqual(correctedAttendanceTimes(record, { checkOut: '05:30' }, zone, overnight), {
    checkedInAt: record.checkedInAt, checkedOutAt: at('02T05:30'),
  });
  assert.deepEqual(correctedAttendanceTimes(record, { checkOut: '06:30' }, zone, overnight), {
    checkedInAt: record.checkedInAt, checkedOutAt: at('02T06:30'),
  });
  assert.deepEqual(correctedAttendanceTimes(record, {}, zone, overnight), { checkedInAt: record.checkedInAt, checkedOutAt: null });
});

test('uses only attendance data that matches the selected date', () => {
  const previous = { date: '2026-12-01' };
  const selected = { date: '2026-12-02' };
  assert.equal(attendanceForDate(previous, selected.date), undefined);
  assert.equal(attendanceForDate(selected, selected.date), selected);
});

test('allows managers to edit another employee but not themselves', () => {
  assert.equal(canEditAttendance('manager', 1, 1), false);
  assert.equal(canEditAttendance('manager', 1, 2), true);
  assert.equal(canEditAttendance('admin', 1, 1), true);
});
