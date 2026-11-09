import type { FaceDetector } from '@mediapipe/tasks-vision';

const cache: Partial<Record<'GPU' | 'CPU', Promise<FaceDetector>>> = {};

/** GPU detection needs WebGL2; some WebViews have it disabled or blocklisted. */
function hasWebGL2(): boolean {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

/**
 * Loads the on-device face detector once (≈15 MB, cached by the browser afterwards).
 * Uses the GPU when the device supports it; `cpu` forces the slower, more compatible CPU path.
 */
export function loadFaceDetector(cpu = false): Promise<FaceDetector> {
  const delegate = cpu || !hasWebGL2() ? 'CPU' : 'GPU';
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
