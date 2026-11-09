import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { FRAME_COUNT, FRAME_INTERVAL_MS, MAX_FRAME_BYTES, type LivenessMove, type LivenessStep } from '../src/liveness';
import { requireVerifier, sha256Bytes, unavailable, verifyFace } from './face-verifier';
import type { AppEnv } from './types';

const STEP_TTL = 30_000;
const ATTEMPT_TTL = 120_000;
const TICKET_TTL = 35_000;
const random = (size: number) => {
  const sample = new Uint8Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= 256 - 256 % size);
  return sample[0] % size;
};
const side = () => random(2) ? 'left' : 'right';
function moves(): LivenessMove[] {
  const sequence: LivenessMove[] = ['blink', `look-${side()}`, `turn-${side()}`, `tilt-${side()}`];
  for (let i = sequence.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [sequence[i], sequence[j]] = [sequence[j], sequence[i]];
  }
  return sequence;
}

type Action = 'in' | 'out';
interface Attempt {
  id: string;
  sequence: string;
  step: number;
  nonce: string;
  issued_at: number;
  expires_at: number;
  claimed: number;
  embedding: string;
}

const invalid = () => new HTTPException(422, { message: 'This face check is missing, expired or already used. Start a new face check.' });
const view = (id: string, nonce: string, sequence: LivenessMove[], step: number): LivenessStep =>
  ({ id, nonce, step, total: sequence.length, move: sequence[step] });

export async function startLiveness(c: Context<AppEnv>, action: Action, shiftId: number | null) {
  requireVerifier(c.env);
  const now = Date.now();
  const userId = c.get('user').id;
  const id = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const sequence = moves();
  const result = await c.env.DB.prepare(
    `INSERT INTO attendance_liveness (user_id, id, token_hash, face_version, action, shift_id, sequence, nonce, issued_at, expires_at)
     SELECT user_id, ?, ?, version, ?, ?, ?, ?, ?, ? FROM attendance_faces WHERE user_id = ?
     ON CONFLICT(user_id) DO UPDATE SET id = excluded.id, token_hash = excluded.token_hash,
       face_version = excluded.face_version, action = excluded.action, shift_id = excluded.shift_id,
       sequence = excluded.sequence, step = 0, nonce = excluded.nonce, issued_at = excluded.issued_at,
       expires_at = excluded.expires_at, claimed = 0, photo_digest = NULL, face_score = NULL`,
  ).bind(id, c.get('tokenHash'), action, shiftId, JSON.stringify(sequence), nonce, now, now + ATTEMPT_TTL, userId).run();
  if (!result.meta.changes) throw new HTTPException(422, { message: 'Ask your admin to set up face verification in People before clocking in or out.' });
  return c.json(view(id, nonce, sequence, 0), 201);
}

export async function submitLivenessStep(c: Context<AppEnv>) {
  const { DB } = c.env;
  const userId = c.get('user').id;
  const id = c.req.param('id');
  if (!id || id.length !== 36) throw invalid();
  const arrived = Date.now();
  const attempt = await DB.prepare(
    `SELECT l.*, f.embedding FROM attendance_liveness l JOIN attendance_faces f
       ON f.user_id = l.user_id AND f.version = l.face_version
     WHERE l.user_id = ? AND l.id = ? AND l.token_hash = ? AND l.photo_digest IS NULL`,
  ).bind(userId, id, c.get('tokenHash')).first<Attempt>();
  if (!attempt || attempt.claimed || attempt.expires_at <= arrived || arrived - attempt.issued_at > STEP_TTL) throw invalid();
  if (arrived - attempt.issued_at < (FRAME_COUNT - 1) * FRAME_INTERVAL_MS - 250) throw invalid();

  const form = await c.req.formData().catch(() => { throw invalid(); });
  const frames = form.getAll('frame');
  if (form.get('nonce') !== attempt.nonce || frames.length !== FRAME_COUNT ||
    !frames.every((frame): frame is File => frame instanceof File && frame.type === 'image/jpeg' && frame.size > 0 && frame.size <= MAX_FRAME_BYTES)) {
    throw invalid();
  }

  const claim = await DB.prepare('UPDATE attendance_liveness SET claimed = 1 WHERE user_id = ? AND id = ? AND nonce = ? AND claimed = 0')
    .bind(userId, id, attempt.nonce).run();
  if (!claim.meta.changes) throw invalid();
  const sequence = JSON.parse(attempt.sequence) as LivenessMove[];
  const request = new FormData();
  request.set('move', sequence[attempt.step]);
  request.set('reference', attempt.embedding);
  for (const frame of frames) request.append('frame', frame, 'frame.jpg');
  const result = await verifyFace(c.env, '/step', request) as { faceScore?: unknown } | null;
  const score = result?.faceScore;
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) throw unavailable();

  const step = attempt.step + 1;
  const nonce = crypto.randomUUID();
  const finished = step === sequence.length;
  const digest = finished ? await sha256Bytes(new Uint8Array(await frames.at(-1)!.arrayBuffer())) : null;
  const now = Date.now();
  const updated = await DB.prepare(
    `UPDATE attendance_liveness SET nonce = ?, step = ?, claimed = 0, issued_at = ?, expires_at = ?, photo_digest = ?, face_score = ?
     WHERE user_id = ? AND id = ? AND nonce = ? AND expires_at > ?`,
  ).bind(nonce, step, now, finished ? now + TICKET_TTL : attempt.expires_at, digest, finished ? score : null,
    userId, id, attempt.nonce, now).run();
  if (!updated.meta.changes) throw invalid();
  if (finished) return c.json({ ticket: id, faceScore: score });
  return c.json({ next: view(id, nonce, sequence, step) });
}

export async function consumeLiveness(c: Context<AppEnv>, ticket: string | File | null, action: Action, shiftId: number | null, bytes: Uint8Array<ArrayBuffer>) {
  if (typeof ticket !== 'string' || ticket.length !== 36) throw invalid();
  const digest = await sha256Bytes(bytes);
  const proof = await c.env.DB.prepare(
    `DELETE FROM attendance_liveness
     WHERE user_id = ? AND id = ? AND token_hash = ? AND action = ? AND shift_id IS ?
       AND expires_at > ? AND photo_digest = ? AND face_score IS NOT NULL
       AND face_version = (SELECT version FROM attendance_faces WHERE user_id = attendance_liveness.user_id)
     RETURNING face_score`,
  ).bind(c.get('user').id, ticket, c.get('tokenHash'), action, shiftId, Date.now(), digest).first<{ face_score: number }>();
  if (!proof) throw invalid();
  return proof.face_score;
}
