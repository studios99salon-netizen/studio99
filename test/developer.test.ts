import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../worker/index';
import { resetDb } from './db';

const PIN = '482913';
let network = 0;

async function enter(pin: unknown, secret: string | undefined = PIN) {
  const ctx = createExecutionContext();
  const request = new Request('https://example.test/api/app/developer', {
    method: 'POST', body: JSON.stringify({ pin }), headers: { 'CF-Connecting-IP': `203.0.113.${network}`, 'Content-Type': 'application/json' },
  });
  const res = await worker.fetch(request as Parameters<typeof worker.fetch>[0], { ...env, DEVELOPER_PIN: secret } as unknown as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe('the developer PIN', () => {
  beforeEach(async () => {
    network++;
    await resetDb();
  });

  it('lets the right PIN in and nothing else', async () => {
    expect((await enter('000000')).status).toBe(403);
    expect((await enter('')).status).toBe(400);
    const right = await enter(PIN);
    expect(right.status).toBe(200);
    // It only says yes: no sign-in comes with it.
    expect(await right.json()).toEqual({ ok: true });
  });

  it('is off until the secret is set', async () => {
    expect((await enter(PIN, '')).status).toBe(404);
  });

  it('stops a network after five wrong PINs, even with the right one', async () => {
    for (let i = 0; i < 5; i++) expect((await enter('111111')).status).toBe(403);
    expect((await enter(PIN)).status).toBe(429);
  });
});
