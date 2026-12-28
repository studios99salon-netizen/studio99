import { AVERAGE_FACE } from './face-average';

/**
 * Shared rules for the on-device face scan (FACE_CHECK_MODE=basic). The phone runs the open-source Human library
 * (https://github.com/vladmandic/human) on a few kept frames: FaceRes for a 1024-number face embedding, and its
 * anti-spoofing and liveness models. Live blink and head-turn prompts use MediaPipe Face Landmarker. The Worker stores
 * the embeddings and decides every match.
 */

/** Stored with each embedding so a different engine's reference is never compared with this one. */
export const DEVICE_FACE_MODEL = 'human-faceres-v1';
export const EMBEDDING_SIZE = 1024;

/**
 * The one-time scan keeps an embedding facing the camera and one turned to each side, so a turned face at clock-in
 * still has a close reference. The front-facing one comes first.
 */
export const SCAN_POSES = ['center', 'turn-1', 'turn-2'] as const;
export type ScanPose = typeof SCAN_POSES[number];

/**
 * Final, front-facing clock-in frame against the best saved reference. Measured on Human's 106 sample photos: about 1 in
 * 1,000 strangers reach this, and the same person in dim, warm or backlit light stays above 0.6.
 */
export const MIN_MATCH = 0.4;
/** Every other frame in a scan or clock-in (turned heads score lower) must still be the same person. */
export const MIN_POSE_MATCH = 0.2;
/** A clock-in this close to the one-time scan also becomes a reference, so slow changes in looks keep matching. */
export const MIN_LEARN = 0.5;
/** …unless a saved reference is already this close, when it would add nothing. */
export const LEARNED_ENOUGH = 0.8;
/** How many clock-ins are kept as extra references. The one-time scan itself never changes. */
export const MAX_LEARNED = 4;
/**
 * Embeddings of blurred or very dark frames are short and look alike whoever is in them, so nothing below this length is
 * compared. Sharp frames measure 8 to 13.
 */
export const MIN_CLARITY = 6;
/** Human's anti-spoofing ("real") and liveness ("live") confidences, 0–1. */
export const MIN_REAL = 0.5;
export const MIN_LIVE = 0.5;

/** How much detail the model saw in a frame: the length of its embedding. */
export const faceClarity = (e: readonly number[]) => Math.sqrt(e.reduce((sum, n) => sum + n * n, 0));

/**
 * How alike two faces are, from about 0 (strangers) to 1 (identical): the cosine between the embeddings once the part
 * every face shares is taken away. Human's own `match.similarity` measures plain distance, which calls any two blurry
 * faces the same person and two sharp photos of one person different.
 */
export function faceSimilarity(a: readonly number[], b: readonly number[]): number {
  const lengthA = faceClarity(a);
  const lengthB = faceClarity(b);
  if (a.length !== AVERAGE_FACE.length || b.length !== a.length || !lengthA || !lengthB) return 0;
  let dot = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] / lengthA - AVERAGE_FACE[i];
    const y = b[i] / lengthB - AVERAGE_FACE[i];
    dot += x * y;
    sumA += x * x;
    sumB += y * y;
  }
  return sumA && sumB ? Math.max(0, dot / Math.sqrt(sumA * sumB)) : 0;
}

/** The closest stored pose for one embedding. */
export const bestMatch = (embedding: readonly number[], references: readonly (readonly number[])[]) =>
  references.reduce((best, ref) => Math.max(best, faceSimilarity(embedding, ref)), 0);
