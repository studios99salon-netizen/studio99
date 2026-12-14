import { createExecutionContext, env } from 'cloudflare:test';
import { expect, it, vi } from 'vitest';
import worker from '../worker/index';
import { DEMO_DATABASE, DEMO_EMAIL } from '../worker/demo';
import { peopleIn } from '../src/staff-import';

it('routes both sign-in formats to the demo with the original request body', async () => {
  const serveDemo = vi.fn(async (req: Request) => Response.json(await req.json()));
  const getByName = vi.fn(() => ({ serveDemo }));
  const bindings = { ...env, MONGO: { getByName } as unknown as Env['MONGO'] };
  for (const body of [{ login: ' ' + DEMO_EMAIL.toUpperCase() + ' ' }, { email: DEMO_EMAIL }]) {
    const request = new Request('https://example.test/api/auth/login', { method: 'POST', body: JSON.stringify(body) });
    const response = await worker.fetch(request as Parameters<typeof worker.fetch>[0], bindings, createExecutionContext());
    expect(getByName).toHaveBeenCalledWith(DEMO_DATABASE);
    expect(await response.json()).toEqual(body);
  }
});

it('imports staff names even when an employee ID comes first', () => {
  const rows = [['Employee ID', 'Full name', 'Salary'], ['E123', 'Priya Rao', '25000']];
  expect(peopleIn([{ name: 'Branch', rows }])).toMatchObject([{ name: 'Priya Rao', salaryPaise: 2500000 }]);
});
