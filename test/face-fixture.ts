import { sha256Hex } from '../worker/crypto';
import { sha256Bytes } from '../worker/face-verifier';
import { db } from './db';

export const EMBEDDING = JSON.stringify([1, ...Array<number>(127).fill(0)]);

/** Stand in for completed inference in tests that focus on GPS, shifts, exports and audit. */
export async function withFaceTicket(form: FormData, token: string, action: 'in' | 'out' = 'in', shiftId: number | null = null) {
  const tokenHash = await sha256Hex(token);
  const photo = form.get('photo') as File;
  const id = crypto.randomUUID();
  const digest = await sha256Bytes(new Uint8Array(await photo.arrayBuffer()));
  const { user_id: userId } = (await db().sessions.findOne({ _id: tokenHash }))!;
  await db().attendance_faces.updateOne({ _id: userId }, {
    $setOnInsert: { user_id: userId, version: 'test-face', embedding: EMBEDDING, model: 'sface', photo_key: null, enrolled_at: null },
  }, { upsert: true });
  await db().attendance_liveness.replaceOne({ _id: userId }, {
    user_id: userId, id, token_hash: tokenHash, face_version: 'test-face', action, shift_id: shiftId, sequence: '[]', step: 4,
    nonce: 'done', issued_at: Date.now(), expires_at: Date.now() + 30_000, claimed: false, photo_digest: digest, face_score: 0.93,
  }, { upsert: true });
  form.set('livenessTicket', id);
  return form;
}
