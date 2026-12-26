import type { FaceLandmarkerResult } from '@mediapipe/tasks-vision';
import type { Config, Human } from '@vladmandic/human';

/**
 * Basic-mode face check, all on the phone:
 * - Live tracking uses Google's MediaPipe Face Landmarker (see loadFaceLandmarker in face.ts): head angle from its pose
 *   matrix and a trained blink score from its blendshapes, fast enough for every frame.
 * - The open-source Human library (MIT, https://github.com/vladmandic/human) runs only on the few frames that are kept,
 *   for the FaceRes face embedding and its anti-spoofing and liveness scores.
 * Models are served from /models and cached by the service worker, so nothing loads from a CDN.
 */

let engine: Promise<Human> | undefined;

async function create(backend: 'webgl' | 'cpu') {
  const { Human } = await import('@vladmandic/human');
  const human = new Human({
    backend,
    modelBasePath: '/models/human/',
    debug: false,
    cacheSensitivity: 0,
    filter: { enabled: true, equalization: false, flip: false },
    face: {
      enabled: true,
      detector: { rotation: false, maxDetected: 2, minConfidence: 0.5, skipFrames: 0, skipTime: 0, return: false },
      mesh: { enabled: true },
      iris: { enabled: false },
      attention: { enabled: false },
      // Never reuse an earlier frame's result: every score must come from the frame it is about.
      description: { enabled: true, skipFrames: 0, skipTime: 0 },
      antispoof: { enabled: true, skipFrames: 0, skipTime: 0 },
      liveness: { enabled: true, skipFrames: 0, skipTime: 0 },
      emotion: { enabled: false },
      gear: { enabled: false },
    },
    body: { enabled: false }, hand: { enabled: false }, object: { enabled: false },
    gesture: { enabled: false }, segmentation: { enabled: false },
  } as Partial<Config>);
  // No warm-up pass: it costs seconds on a phone, and the first real frame compiles the same shaders.
  await human.load();
  return human;
}

/** Loads Human once (≈12 MB of models the first time). Falls back to the CPU on phones without working WebGL. */
export function loadFaceEngine(): Promise<Human> {
  engine ??= create('webgl').catch(() => create('cpu')).catch((err) => {
    engine = undefined;
    throw err;
  });
  return engine;
}

// Human shares mutable model state across frames. Keep inference serial even if a scan
// is cancelled and another starts while the GPU is still finishing a turn.
let pending = Promise.resolve();

export function analyzeFace(input: HTMLCanvasElement, front: boolean, attempt: { cancel: boolean }) {
  const task = pending.then(async () => {
    if (attempt.cancel) return [];
    const human = await loadFaceEngine();
    if (attempt.cancel) return [];
    // Both turns need identity embeddings. Only the front photo supplies live/real scores.
    const result = await human.detect(input, {
      face: { antispoof: { enabled: front }, liveness: { enabled: front } },
    } as Partial<Config>);
    return result.face;
  });
  pending = task.then(() => {}, () => {});
  return task;
}

export interface FaceReading {
  /** Head turn in degrees; the sign only tells the two sides apart. */
  yaw: number;
  /** MediaPipe's blink score averaged over both eyes: about 0–0.3 open, above 0.5 closed. */
  blink: number;
  /** Face width as a share of the frame width. */
  size: number;
  /** Clockwise tilt of the eye line in degrees: about 0 upright, about ±90 when the camera picture lies on its side. */
  tilt: number;
}

/** Reads one face from a Face Landmarker result. */
export function readFace(result: FaceLandmarkerResult, index = 0, aspect = 1): FaceReading | null {
  const marks = result.faceLandmarks[index];
  if (!marks?.length) return null;
  let minX = 1;
  let maxX = 0;
  for (const p of marks) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; }
  const shapes = result.faceBlendshapes[index]?.categories ?? [];
  const score = (name: string) => shapes.find((c) => c.categoryName === name)?.score ?? 0;
  const matrix = result.facialTransformationMatrixes[index]?.data;
  // Rotation part of the 4×4 pose matrix. A pure head turn puts ±sin(yaw) in this cell in either storage order.
  const yaw = matrix ? (Math.asin(Math.max(-1, Math.min(1, matrix[8]))) * 180) / Math.PI : 0;
  // Outer eye corners. `aspect` (height ÷ width) turns the 0–1 positions into real distances.
  const [a, b] = [marks[33], marks[263]];
  const tilt = a && b ? (Math.atan2((b.y - a.y) * aspect, b.x - a.x) * 180) / Math.PI : 0;
  return { yaw, blink: (score('eyeBlinkLeft') + score('eyeBlinkRight')) / 2, size: maxX - minX, tilt };
}
