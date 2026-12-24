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
