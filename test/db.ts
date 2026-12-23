// Test helpers for the test database (a throwaway schema on Neon's dev branch; see vitest.config.ts).
import { env } from 'cloudflare:test';
import { database, newUser } from '../worker/db';
import { AUTO, withDatabase } from '../worker/mongo';
import { forgetPolicy } from '../worker/settings';
import type { Role } from '../worker/types';

export const db = () => database(env);

/**
 * Empties every collection; each test starts from nothing, except that attendance has started (long ago), as on a
 * running salon. A test of the "not started" state clears it through the settings API.
 */
export async function resetDb() {
  await withDatabase(env, async () => {
    await db().reset();
    await db().settings.replaceOne({ _id: 'attendance_start' }, { value: '2000-01-01' }, { upsert: true });
  });
  forgetPolicy();
}

export async function insertUser(f: { email: string; hash: string; salt: string; role?: Role; siteId?: number | null; name?: string }) {
  const { insertedId } = await db().users.insertOne(newUser({
    _id: AUTO, email: f.email, name: f.name ?? f.email.split('@')[0], password_hash: f.hash, salt: f.salt, role: f.role ?? 'staff', site_id: f.siteId ?? null,
  }));
  return insertedId as number;
}

export async function insertSite(name: string, lat: number, lng: number, radius = 150) {
  const { insertedId } = await db().sites.insertOne({ _id: AUTO, name, lat, lng, radius_m: radius });
  return insertedId as number;
}

/** Makes someone a manager of a branch (was an INSERT INTO site_managers). */
export const addManager = (userId: number, siteId: number) =>
  db().users.updateOne({ _id: userId }, { $addToSet: { managed_site_ids: siteId } });

export async function insertAttendance(f: { userId: number; date: string; checkedInAt: number; photoKey?: string }) {
  const { insertedId } = await db().attendance.insertOne({
    _id: AUTO, user_id: f.userId, date: f.date, checked_in_at: f.checkedInAt, photo_key: f.photoKey ?? 'k', lat: 0, lng: 0, accuracy_m: 5,
    site_id: null, distance_m: 0, face_score: 0.9, checked_out_at: null, checkout_photo_key: null, corrected_at: null, source: 'selfie',
  });
  return insertedId as number;
}
