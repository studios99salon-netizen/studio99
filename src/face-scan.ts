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

/** Final, front-facing clock-in frame against the best stored pose. Human treats 0.5 as a match; this is stricter. */
export const MIN_MATCH = 0.6;
/** Every other frame in a scan or clock-in (turned heads score lower) must still be the same person. */
export const MIN_POSE_MATCH = 0.45;
/** Human's anti-spoofing ("real") and liveness ("live") confidences, 0–1. */
export const MIN_REAL = 0.5;
export const MIN_LIVE = 0.5;

/**
 * Human's `match.similarity` (order 2, multiplier 25, normalised to 0.2–0.8), so the thresholds above mean the same
 * thing on the phone and in the Worker. Returns 0 (different) to 1 (identical).
 */
export function faceSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  const dist = Math.round(100 * 25 * sum) / 100;
  if (dist === 0) return 1;
  const norm = (1 - Math.sqrt(dist) / 100 - 0.2) / (0.8 - 0.2);
  return Math.round(100 * Math.max(Math.min(norm, 1), 0)) / 100;
}

/** The closest stored pose for one embedding. */
export const bestMatch = (embedding: readonly number[], references: readonly (readonly number[])[]) =>
  references.reduce((best, ref) => Math.max(best, faceSimilarity(embedding, ref)), 0);
