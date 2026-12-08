import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attendanceForDate, canEditAttendance } from '../src/attendance-actions.ts';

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
