// The Postgres layer itself (worker/mongo.ts): what the rest of the app relies on when two people act at once, and that
// anything it can't translate fails instead of being ignored.
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { AUTO, isDuplicate, mongo } from '../worker/mongo';
import { db, insertAttendance, insertSite, resetDb } from './db';

beforeEach(resetDb);
const RACERS = 6;
const race = <T>(fn: (i: number) => PromiseLike<T>) => Promise.allSettled(Array.from({ length: RACERS }, async (_, i) => fn(i)));
const won = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === 'fulfilled').length;

describe('writes at the same moment', () => {
  it('lets one conditional change to a journaled record through, and records it once', async () => {
    const id = await insertAttendance({ userId: 1, date: '2026-12-01', checkedInAt: 1 });
    const results = await race((i) => db().batch([
      db().attendance.updateOne({ _id: id, checked_out_at: null }, { $set: { checked_out_at: 100 + i } }).require(),
    ]));
    expect(won(results)).toBe(1);
    expect(await db().change_log.count({ c: 'attendance', doc_id: id, op: 'update' })).toBe(1);
  });

  it('lets one conditional change to an ordinary record through', async () => {
    const raw = mongo(env).collection('messages');
    const { insertedId } = await raw.insertOne({ _id: AUTO, claimed: null });
    const results = await race((i) => raw.updateOne({ _id: insertedId, claimed: null }, { $set: { claimed: i } }));
    expect(results.map((r) => (r.status === 'fulfilled' ? r.value.changes : -1)).sort()).toEqual([0, 0, 0, 0, 0, 1]);
  });

  it('gives every new record its own number', async () => {
    const results = await race((i) => db().sites.insertMany([0, 1, 2].map((n) => ({ _id: AUTO, name: `S${i}-${n}`, lat: 0, lng: 0, radius_m: 1 }))));
    const ids = results.flatMap((r) => (r.status === 'fulfilled' ? (r.value.insertedIds as number[]) : []));
    expect(new Set(ids).size).toBe(RACERS * 3);
  });

  it('saves a setting that several people create together', async () => {
    const results = await race((i) => db().settings.replaceOne({ _id: 'race' }, { value: String(i) }, { upsert: true }));
    expect(won(results)).toBe(RACERS);
    expect(await db().settings.count({ _id: 'race' })).toBe(1);
  });
});

it('sets $setOnInsert values on a new record only', async () => {
  const save = (n: number) => db().settings.updateOne({ _id: 'once' }, { $set: { value: `v${n}` }, $setOnInsert: { first: n } }, { upsert: true });
  await save(1);
  await save(2);
  expect(await db().settings.findOne({ _id: 'once' })).toMatchObject({ value: 'v2', first: 1 });
});

describe('batches', () => {
  it('saves nothing when a later step matches nothing', async () => {
    const id = await insertSite('Office', 1, 1);
    await expect(db().batch([
      db().sites.updateOne({ _id: id }, { $set: { name: 'Changed' } }),
      db().sites.updateOne({ _id: 999_999 }, { $set: { name: 'x' } }).require(),
    ])).rejects.toThrow();
    expect((await db().sites.findOne({ _id: id }))?.name).toBe('Office');
  });

  it('still refuses a real duplicate', async () => {
    const codes = mongo(env).collection('employee_codes');
    await codes.insertOne({ _id: AUTO, code: '12345', user_id: null });
    const error = await codes.insertOne({ _id: AUTO, code: '12345', user_id: null }).then(() => null, (e: unknown) => e);
    expect(isDuplicate(error)).toBe(true);
    // Many codes can wait without a person.
    await codes.insertOne({ _id: AUTO, code: '12346', user_id: null });
  });
});

it('refuses what it cannot translate', async () => {
  const raw = mongo(env).collection('messages');
  await expect(raw.updateOne({ _id: 1 }, { $push: { a: 1 } })).rejects.toThrow(/Unsupported/);
  await expect(raw.find({ a: { $elemMatch: { b: 1 } } })).rejects.toThrow(/Unsupported/);
  await expect(raw.aggregate([{ $match: {} }, { $bucket: {} }])).rejects.toThrow(/Unsupported/);
});
