import { env } from 'cloudflare:test';
import { sha256Hex } from '../worker/crypto';
import { sha256Bytes } from '../worker/face-verifier';

export const EMBEDDING = JSON.stringify([1, ...Array<number>(127).fill(0)]);

/** Stand in for completed inference in tests that focus on GPS, shifts, exports and audit. */
export async function withFaceTicket(form: FormData, token: string, action: 'in' | 'out' = 'in', shiftId: number | null = null) {
  const tokenHash = await sha256Hex(token);
  const photo = form.get('photo') as File;
  const id = crypto.randomUUID();
  const digest = await sha256Bytes(new Uint8Array(await photo.arrayBuffer()));
  const { user_id: userId } = (await env.DB.prepare('SELECT user_id FROM sessions WHERE token_hash = ?').bind(tokenHash).first<{ user_id: number }>())!;
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO attendance_faces (user_id, version, embedding) VALUES (?, 'test-face', ?)").bind(userId, EMBEDDING),
    env.DB.prepare(`INSERT OR REPLACE INTO attendance_liveness (user_id, id, token_hash, face_version, action, shift_id, sequence, step,
      nonce, issued_at, expires_at, photo_digest, face_score) VALUES (?, ?, ?, 'test-face', ?, ?, '[]', 4, 'done', ?, ?, ?, 0.93)`)
      .bind(userId, id, tokenHash, action, shiftId, Date.now(), Date.now() + 30_000, digest),
  ]);
  form.set('livenessTicket', id);
  return form;
}
