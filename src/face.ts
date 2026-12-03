import type { FaceDetector, FaceLandmarker } from '@mediapipe/tasks-vision';

const cache: Partial<Record<'GPU' | 'CPU', Promise<FaceDetector>>> = {};

/** GPU detection needs WebGL2; some WebViews have it disabled or blocklisted. */
function hasWebGL2(): boolean {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

let distrusted = false;
/**
 * Some phones load the GPU detector and then see nothing through it, with no error to catch. Once the CPU detector
 * has found a face after the GPU one stayed silent, the rest of this visit uses the CPU.
 */
export function distrustGpu() {
  distrusted = true;
}

/**
 * Loads the on-device face detector once (≈15 MB, cached by the browser afterwards).
 * Uses the GPU when the device supports it; `cpu` forces the slower, more compatible CPU path.
 */
export function loadFaceDetector(cpu = false): Promise<FaceDetector> {
  const delegate = cpu || distrusted || !hasWebGL2() ? 'CPU' : 'GPU';
  cache[delegate] ??= (async () => {
    const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe');
    const make = (d: 'GPU' | 'CPU') => FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite', delegate: d },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.5,
    });
    try {
      return await make(delegate);
    } catch (err) {
      if (delegate === 'CPU') throw err;
      return make('CPU');
    }
  })().catch((err) => {
    delete cache[delegate];
    throw err;
  });
  return cache[delegate]!;
}

const landmarkers: Partial<Record<'GPU' | 'CPU', Promise<FaceLandmarker>>> = {};
/** Which processor the live tracker ended up on, for the face-check diagnostics log. */
export const landmarkerInfo: { delegate: 'GPU' | 'CPU' | null } = { delegate: null };

/**
 * Live face tracking for the basic-mode face scan (≈3.6 MB, cached by the service worker): 478 landmarks, a head-pose
 * matrix and blendshapes such as eyeBlinkLeft/Right, fast enough for every camera frame on mid-range phones.
 */
export function loadFaceLandmarker(cpu = false): Promise<FaceLandmarker> {
  const delegate = cpu || distrusted || !hasWebGL2() ? 'CPU' : 'GPU';
  landmarkers[delegate] ??= (async () => {
    const { FilesetResolver, FaceLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe');
    const make = (d: 'GPU' | 'CPU') => FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: '/models/face_landmarker.task', delegate: d },
      runningMode: 'VIDEO',
      numFaces: 2,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    try {
      const made = await make(delegate);
      landmarkerInfo.delegate = delegate;
      return made;
    } catch (err) {
      if (delegate === 'CPU') throw err;
      const made = await make('CPU');
      landmarkerInfo.delegate = 'CPU';
      return made;
    }
  })().catch((err) => {
    delete landmarkers[delegate];
    throw err;
  });
  return landmarkers[delegate]!;
}
