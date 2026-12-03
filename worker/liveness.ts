import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { FRAME_COUNT, FRAME_INTERVAL_MS, MAX_FRAME_BYTES, type LivenessMove, type LivenessStep } from '../src/liveness';
import { requireVerifier, sha256Bytes, unavailable, verifyFace } from './face-verifier';
import { database } from './db';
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
  claimed: boolean;
  face_version: string;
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
  const db = database(c.env);
  const face = await db.attendance_faces.findOne({ _id: userId, model: 'sface' });
  if (!face) throw new HTTPException(422, { message: 'Ask your admin to set up face verification in People before clocking in or out.' });
  // One attempt per person: a new one replaces any earlier attempt.
  await db.attendance_liveness.replaceOne({ _id: userId }, {
    user_id: userId, id, token_hash: c.get('tokenHash'), face_version: face.version, action, shift_id: shiftId,
    sequence: JSON.stringify(sequence), step: 0, nonce, issued_at: now, expires_at: now + ATTEMPT_TTL, claimed: false,
    photo_digest: null, face_score: null,
  }, { upsert: true });
  return c.json(view(id, nonce, sequence, 0), 201);
}

export async function submitLivenessStep(c: Context<AppEnv>) {
  const db = database(c.env);
  const userId = c.get('user').id;
  const id = c.req.param('id');
  if (!id || id.length !== 36) throw invalid();
  const arrived = Date.now();
  const attempt = await db.attendance_liveness.findOne({ _id: userId, id, token_hash: c.get('tokenHash'), photo_digest: null }) as Attempt | null;
  const face = attempt ? await db.attendance_faces.findOne({ _id: userId, version: attempt.face_version }) : null;
  if (!face) throw invalid();
  if (!attempt || attempt.claimed || attempt.expires_at <= arrived || arrived - attempt.issued_at > STEP_TTL) throw invalid();
  if (arrived - attempt.issued_at < (FRAME_COUNT - 1) * FRAME_INTERVAL_MS - 250) throw invalid();

  const form = await c.req.formData().catch(() => { throw invalid(); });
  const frames = form.getAll('frame');
  if (form.get('nonce') !== attempt.nonce || frames.length !== FRAME_COUNT ||
    !frames.every((frame): frame is File => frame instanceof File && frame.type === 'image/jpeg' && frame.size > 0 && frame.size <= MAX_FRAME_BYTES)) {
    throw invalid();
  }

  const claim = await db.attendance_liveness.updateOne({ _id: userId, id, nonce: attempt.nonce, claimed: false }, { $set: { claimed: true } });
  if (!claim.changes) throw invalid();
  const sequence = JSON.parse(attempt.sequence) as LivenessMove[];
  const request = new FormData();
  request.set('move', sequence[attempt.step]);
  request.set('reference', face.embedding);
  for (const frame of frames) request.append('frame', frame, 'frame.jpg');
  const result = await verifyFace(c.env, '/step', request) as { faceScore?: unknown } | null;
  const score = result?.faceScore;
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) throw unavailable();

  const step = attempt.step + 1;
  const nonce = crypto.randomUUID();
  const finished = step === sequence.length;
  const digest = finished ? await sha256Bytes(new Uint8Array(await frames.at(-1)!.arrayBuffer())) : null;
  const now = Date.now();
  const updated = await db.attendance_liveness.updateOne(
    { _id: userId, id, nonce: attempt.nonce, expires_at: { $gt: now } },
    { $set: { nonce, step, claimed: false, issued_at: now, expires_at: finished ? now + TICKET_TTL : attempt.expires_at, photo_digest: digest, face_score: finished ? score : null } },
  );
  if (!updated.changes) throw invalid();
  if (finished) return c.json({ ticket: id, faceScore: score });
  return c.json({ next: view(id, nonce, sequence, step) });
}

export async function consumeLiveness(c: Context<AppEnv>, ticket: string | File | null, action: Action, shiftId: number | null, bytes: Uint8Array<ArrayBuffer>) {
  if (typeof ticket !== 'string' || ticket.length !== 36) throw invalid();
  const digest = await sha256Bytes(bytes);
  const db = database(c.env);
  const userId = c.get('user').id;
  const face = await db.attendance_faces.findOne({ _id: userId });
  const proof = face && await db.attendance_liveness.findOneAndDelete({
    _id: userId, id: ticket, token_hash: c.get('tokenHash'), action, shift_id: shiftId,
    expires_at: { $gt: Date.now() }, photo_digest: digest, face_score: { $ne: null }, face_version: face.version,
  });
  if (!proof) throw invalid();
  return proof.face_score!;
}
