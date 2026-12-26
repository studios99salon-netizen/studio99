import { neonConfig } from '@neondatabase/serverless';
import { afterEach, expect, it, vi } from 'vitest';
import { writeRegistration } from '../worker/onboarding-record';

const originalFetch = neonConfig.fetchFunction;
afterEach(() => { neonConfig.fetchFunction = originalFetch; });

const person = {
  id: 17, name: "Asha O'Neil", birth_year: 2001, gender: 'female',
  created_at: Date.UTC(2025, 11, 31) / 1000, code: '12345', phone: 'private',
};

it('uses the registration year on retry and sends only the intended five values', async () => {
  const send = vi.fn(async (_url: string, _init: { body: string }) =>
    Response.json({ rows: [], fields: [], command: 'INSERT', rowCount: 1 }));
  neonConfig.fetchFunction = send;
  await writeRegistration('postgres://writer:fixture@example.invalid/studio99_onboarding', person);
  const { query, params } = JSON.parse(send.mock.calls[0][1].body);
  expect(params).toEqual(['17', person.name, '24', 'female', '2025-12-31T00:00:00.000Z']);
  expect(query).toContain('ON CONFLICT DO NOTHING');
});

it('rejects the primary database before making a query', async () => {
  const send = vi.fn();
  neonConfig.fetchFunction = send;
  await expect(writeRegistration('postgres://example.invalid/studio99', person)).rejects.toThrow('Wrong onboarding database');
  expect(send).not.toHaveBeenCalled();
});

it('archives corrections with old and new times and excludes biometric, location and photo fields', async () => {
  const { shiftEvent, archiveShifts } = await import('../worker/shift-archive');
  const send = vi.fn(async (_url: string, _init: { body: string }) =>
    Response.json({ rows: [], fields: [], command: 'INSERT', rowCount: 1 }));
  neonConfig.fetchFunction = send;
  const old = { id: 7, user_id: 4, date: '2026-12-31', checked_in_at: 123, checked_out_at: null,
    lat: 1, lng: 2, photo_key: 'private', face_score: 0.9 };
  const event = shiftEvent('correction', 8, { ...old, checked_out_at: 555 }, old);
  await archiveShifts('postgres://writer:fixture@example.invalid/studio99_onboarding', [event]);
  const { params } = JSON.parse(send.mock.calls[0][1].body);
  expect(JSON.parse(params[0])).toEqual([{ _id: event._id, employee: 4, shift: 7, date: old.date,
    action: 'correction', actor: 8, recorded: event.recorded, start_at: 123, end_at: 555, previous_in: 123, previous_out: null }]);
});
