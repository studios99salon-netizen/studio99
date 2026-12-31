import { HTTPException } from 'hono/http-exception';
import {
  bestMatch, DEVICE_FACE_MODEL, EMBEDDING_SIZE, faceClarity, LEARNED_ENOUGH, MAX_LEARNED, MIN_CLARITY, MIN_LEARN, MIN_LIVE, MIN_MATCH,
  MIN_POSE_MATCH, MIN_REAL, SCAN_POSES,
} from '../src/face-scan';
import type { FaceDoc } from './db';
import { basicFaceCheck } from './face-verifier';

/** Which engine's reference counts for this install: the phone's in basic mode, the server verifier otherwise. */
export const activeFaceModel = (env: Env) => (basicFaceCheck(env) ? DEVICE_FACE_MODEL : 'sface');

function embedding(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== EMBEDDING_SIZE) return null;
  return value.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 10) ? value : null;
}

/** A form field holding a JSON list of embeddings, or null when it is missing or malformed. */
function embeddingList(raw: string | File | null, count: { min: number; max: number }): number[][] | null {
  if (typeof raw !== 'string' || raw.length > 200_000) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(parsed) || parsed.length < count.min || parsed.length > count.max) return null;
  const list = parsed.map(embedding);
  return list.every((e): e is number[] => e !== null) ? list : null;
}

function score(raw: string | File | null) {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

/** Marks a refusal that another picture may fix, so the phone keeps the camera open (worker/index.ts). */
export const FACE_REFUSED = 'face-refused';

const notLive = () => new HTTPException(422, {
  message: 'The camera could not confirm a live face. Hold the phone yourself in good light, with nothing covering your face, and try again.',
  cause: FACE_REFUSED,
});

/** The phone's anti-spoofing and liveness confidences for the final frame. */
function requireLive(form: FormData) {
  const real = score(form.get('real'));
  const live = score(form.get('live'));
  if (real === null || live === null || real < MIN_REAL || live < MIN_LIVE) throw notLive();
}

/** Rounded so a five-pose scan stays a small D1 value; four decimals is far below the model's noise. */
const compact = (poses: number[][]) => JSON.stringify(poses.map((e) => e.map((n) => Math.round(n * 1e4) / 1e4)));

/** Checks a one-time scan (one embedding per pose, all the same person) and returns what to store. */
export function readScan(form: FormData): string {
  const poses = embeddingList(form.get('embeddings'), { min: SCAN_POSES.length, max: SCAN_POSES.length });
  if (!poses) throw new HTTPException(400, { message: 'The face scan did not finish. Please scan your face again.' });
  requireLive(form);
  const [center, ...turned] = poses;
  if (faceClarity(center) < MIN_CLARITY) throw unclear();
  if (turned.some((pose) => bestMatch(pose, [center]) < MIN_POSE_MATCH)) {
    throw new HTTPException(422, { message: 'The scan saw a different face partway through. Only you should be in view. Please scan again.' });
  }
  return compact(poses);
}

const unclear = () => new HTTPException(422, {
  message: 'The picture is too blurry or dark to check. Wipe the camera, face the light and try again.',
  cause: FACE_REFUSED,
});

/**
 * Clock-in sends one or more embeddings, the photo's frame last. Every one must match the person's references (their
 * one-time scan and recent clock-ins), and the last, front-facing frame must match closely. `learned` is the new list of
 * recent clock-ins to save, or null when this one adds nothing.
 */
export function requireMatch(form: FormData, face: Pick<FaceDoc, 'embedding' | 'recent'>, note: (score: number, clarity: number) => void = () => {}) {
  let scan: number[][];
  let recent: number[][];
  try {
    scan = JSON.parse(face.embedding) as number[][];
    recent = face.recent ? JSON.parse(face.recent) as number[][] : [];
  } catch { throw new HTTPException(409, { message: 'Your face scan needs to be redone. Ask your admin to reset it.' }); }
  const frames = embeddingList(form.get('embeddings'), { min: 1, max: 8 });
  if (!frames) throw new HTTPException(400, { message: 'The face check did not finish. Please try again.' });
  requireLive(form);
  const references = [...scan, ...recent];
  const final = frames[frames.length - 1];
  const score = bestMatch(final, references);
  const clarity = faceClarity(final);
  note(score, clarity);
  if (clarity < MIN_CLARITY) throw unclear();
  if (score < MIN_MATCH || frames.some((frame) => bestMatch(frame, references) < MIN_POSE_MATCH)) {
    throw new HTTPException(422, { cause: FACE_REFUSED, message: 'This face does not match the face scan saved for your account. Try again in good light, or ask your admin to reset your face scan.' });
  }
  // Always measured against the one-time scan, so the references can never drift step by step to someone else.
  const learn = score < LEARNED_ENOUGH && bestMatch(final, scan) >= MIN_LEARN;
  return { score, learned: learn ? compact([...recent, final].slice(-MAX_LEARNED)) : null };
}
