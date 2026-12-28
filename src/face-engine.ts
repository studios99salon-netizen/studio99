import type { FaceLandmarkerResult } from '@mediapipe/tasks-vision';
import type { Config, Human } from '@vladmandic/human';
import { iosMode } from './phone-app';

/**
 * Basic-mode face check, all on the phone:
 * - Live tracking uses Google's MediaPipe Face Landmarker (see loadFaceLandmarker in face.ts): head angle from its pose
 *   matrix and a trained blink score from its blendshapes, fast enough for every frame.
 * - The open-source Human library (MIT, https://github.com/vladmandic/human) runs only on the few frames that are kept,
 *   for the FaceRes face embedding and its anti-spoofing and liveness scores.
 * Models are served from /models and cached by the service worker, so nothing loads from a CDN.
 */

/** The model files each check needs. They are fetched here first, so a stalled download is noticed and tried again. */
const MODELS = ['blazeface', 'facemesh', 'faceres', 'antispoof', 'liveness'];
const STALLED_MS = 20_000;
/** Longer for the first bytes: an older service worker only answers once it has the whole file. */
const FIRST_BYTES_MS = 60_000;
const DOWNLOAD_TRIES = 3;
/** Loading the files into memory, and matching one frame. Healthy phones need a second or two. */
const LOAD_TICKS = 80;
const MATCH_TICKS = 48;
const TICK_MS = 250;

/** The model files could not be downloaded: the connection is the problem, not the phone. */
export class FaceFilesError extends Error {}

type Backend = 'webgl' | 'cpu';
interface Engine { human: Human; backend: Backend; lost: () => boolean }
interface Gpgpu { gl: WebGLRenderingContext; itemsToPoll: unknown[] }

/** How the face matching is doing, for the face check trace (face-trace.ts). */
export const engineInfo = { ready: false, backend: null as Backend | null, restarts: 0, loadMs: null as number | null, filesReady: 0, filesTotal: MODELS.length * 2, problem: '' };

const gpgpuOf = (human: Human) => (human.tf?.backend?.() as unknown as { gpgpu?: Gpgpu } | undefined)?.gpgpu;

/**
 * Rejects when the work neither finishes nor fails. An iPhone can drop the page's graphics connection (after switching
 * apps, or when memory is short), and Human then waits for it for ever without an error. Only time the page was awake
 * and responsive counts, so a phone that freezes while it prepares the models is never cut off.
 */
function guard<T>(work: Promise<T>, ticks: number, lost: () => boolean = () => false): Promise<T> {
  return new Promise((resolve, reject) => {
    let left = ticks;
    const timer = setInterval(() => {
      if (lost()) stop(() => reject(new Error('graphics connection lost')));
      else if (--left <= 0) stop(() => reject(new Error('face matching took too long')));
    }, TICK_MS);
    const stop = (settle: () => void) => { clearInterval(timer); settle(); };
    work.then((value) => stop(() => resolve(value)), (error) => stop(() => reject(error)));
  });
}

/** Downloads one file into the browser's cache. Gives up on a connection that has gone quiet and starts again. */
async function download(path: string) {
  for (let attempt = 1; ; attempt++) {
    const quiet = new AbortController();
    let timer = setTimeout(() => quiet.abort(), FIRST_BYTES_MS);
    try {
      const response = await fetch(path, { signal: quiet.signal });
      if (!response.ok) throw new Error(`${response.status}`);
      const reader = response.body?.getReader();
      while (reader && !(await reader.read()).done) {
        clearTimeout(timer);
        timer = setTimeout(() => quiet.abort(), STALLED_MS);
      }
      engineInfo.filesReady++;
      return;
    } catch (error) {
      if (attempt === DOWNLOAD_TRIES) throw new FaceFilesError(`${path.split('/').pop()}: ${String(error).slice(0, 80)}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

async function create(backend: Backend): Promise<Engine> {
  const started = performance.now();
  engineInfo.ready = false;
  engineInfo.filesReady = 0;
  const [{ Human }] = await Promise.all([
    import('@vladmandic/human'),
    ...MODELS.flatMap((name) => ['json', 'bin'].map((type) => download(`/models/human/${name}.${type}`))),
  ]);
  const human = new Human({
    backend,
    modelBasePath: '/models/human/',
    // The service worker already keeps these files. Human's own IndexedDB copy only adds another thing to wait for.
    cacheModels: false,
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
  // Human keeps its models for the whole page, even ones that failed to load or sat on a lost graphics connection.
  human.env.initial = true;
  // Human asks the graphics chip "finished yet?" until it says yes, and Safari 27.2 is reported never to say it. iPhones
  // read the result straight away instead, which makes the chip finish first.
  if (iosMode()) human.tf.env().set('WEBGL_FENCE_API_ENABLED', false);
  // No warm-up pass: it costs seconds on a phone, and the first real frame compiles the same shaders.
  await guard(human.load(), LOAD_TICKS);
  // Human only logs a model that failed to load, and every later check would then fail without saying why.
  const models = Object.values(human.models.models).filter(Boolean) as unknown as { executor?: unknown }[];
  if (models.length < MODELS.length || models.some((model) => !model.executor)) throw new FaceFilesError('a model did not load');
  const gl = gpgpuOf(human)?.gl;
  Object.assign(engineInfo, { ready: true, backend: gl ? 'webgl' : 'cpu', loadMs: Math.round(performance.now() - started) });
  return { human, backend: gl ? 'webgl' : 'cpu', lost: () => !!gl?.isContextLost() };
}

let engine: Promise<Engine> | undefined;

/** Loads Human once (≈10 MB of models the first time). Falls back to the CPU on phones without working WebGL. */
export function loadFaceEngine(first: Backend = 'webgl'): Promise<Engine> {
  engine ??= create(first).catch((err) => {
    if (first === 'cpu' || err instanceof FaceFilesError) throw err;
    return create('cpu');
  }).catch((err) => {
    engine = undefined;
    engineInfo.problem = String(err).slice(0, 160);
    throw err;
  });
  return engine;
}

/** Throws away an engine that stopped answering and starts a clean one. */
function restart(broken: Engine, backend: Backend, reason: unknown) {
  engineInfo.restarts++;
  engineInfo.problem = String(reason).slice(0, 160);
  engine = undefined;
  try {
    const { tf } = broken.human;
    const gpgpu = gpgpuOf(broken.human);
    if (gpgpu) gpgpu.itemsToPoll = []; // or it keeps asking the lost connection for an answer
    const webgl = tf.findBackendFactory('webgl');
    if (webgl) {
      tf.removeBackend('webgl');
      tf.registerBackend('webgl', webgl, 2);
    }
  } catch { /* the lost connection could not be cleaned up; the new engine does not use it */ }
  return loadFaceEngine(backend);
}

// Human shares mutable model state across frames. Keep inference serial even if a scan
// is cancelled and another starts while the GPU is still finishing a turn.
let pending = Promise.resolve();

export function analyzeFace(input: HTMLCanvasElement, front: boolean, attempt: { cancel: boolean }) {
  const task = pending.then(async () => {
    if (attempt.cancel) return [];
    let current = await loadFaceEngine();
    for (let tries = 1; ; tries++) {
      if (attempt.cancel) return [];
      try {
        // Both turns need identity embeddings. Only the front photo supplies live/real scores.
        const result = await guard(current.human.detect(input, {
          face: { antispoof: { enabled: front }, liveness: { enabled: front } },
        } as Partial<Config>), MATCH_TICKS, current.lost);
        if (current.lost()) throw new Error('graphics connection lost'); // whatever came back is not a real reading
        return result.face;
      } catch (err) {
        if (current.backend === 'cpu') {
          engine = undefined; // the next try starts clean
          engineInfo.problem = String(err).slice(0, 160);
          throw err;
        }
        // A dropped connection is usually fine once reopened. Anything else goes to the slower, dependable processor.
        current = await restart(current, current.lost() && tries === 1 ? 'webgl' : 'cpu', err);
      }
    }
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
