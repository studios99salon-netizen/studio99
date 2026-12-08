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

test('keeps edits to an after-midnight clock-in and checkout on their calendar day', () => {
  const record = { date: '2026-12-01', checkedInAt: at('02T00:30'), checkedOutAt: at('02T05:45') };
  assert.deepEqual(correctedAttendanceTimes(record, { checkIn: '00:45', checkOut: '06:00' }, zone), {
    checkedInAt: at('02T00:45'), checkedOutAt: at('02T06:00'),
  });
  assert.deepEqual(correctedAttendanceTimes(record, { checkOut: '06:00' }, zone), {
    checkedInAt: record.checkedInAt, checkedOutAt: at('02T06:00'),
  });
});

test('rolls a checkout earlier on the clock into the next day and preserves unchanged times', () => {
  const record = { checkedInAt: at('01T22:30') + 5000, checkedOutAt: null };
  assert.deepEqual(correctedAttendanceTimes(record, { checkOut: '06:00' }, zone), {
    checkedInAt: record.checkedInAt, checkedOutAt: at('02T06:00'),
  });
  assert.deepEqual(correctedAttendanceTimes(record, {}, zone), record);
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
