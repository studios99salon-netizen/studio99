import { expect, it, vi } from 'vitest';
import { writeRegistration } from '../worker/onboarding-record';

const insert = vi.hoisted(() => vi.fn());
vi.mock('@neondatabase/serverless', () => ({ neon: () => insert }));

const person = {
  id: 17, name: "Asha O'Neil", birth_year: 2001, gender: 'female',
  created_at: Date.UTC(2025, 11, 31) / 1000, code: '12345', phone: 'private',
};

it('uses the registration year on retry and sends only the intended five values', async () => {
  await writeRegistration('postgres://example.invalid/studio99_onboarding', person);
  const [query, ...values] = insert.mock.calls[0];
  expect(values).toEqual([17, person.name, 24, 'female', '2025-12-31T00:00:00.000Z']);
  expect(query.join('')).toContain('ON CONFLICT DO NOTHING');
});

it('rejects the primary database before making a query', async () => {
  insert.mockClear();
  await expect(writeRegistration('postgres://example.invalid/studio99', person)).rejects.toThrow('Wrong onboarding database');
  expect(insert).not.toHaveBeenCalled();
});
