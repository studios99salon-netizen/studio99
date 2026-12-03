// Copies MediaPipe's WebAssembly runtime and the Human face models into public/ so the app (and the Android build)
// can run face checks without loading code or models from a CDN.
import { copyFileSync, mkdirSync } from 'node:fs';
const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dest = 'public/mediapipe';
mkdirSync(dest, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(`${src}/${f}`, `${dest}/${f}`);
console.log('MediaPipe runtime copied to public/mediapipe');

// Basic-mode face scan (kept frames only): detection, mesh, FaceRes (embedding), anti-spoofing and liveness.
const humanSrc = 'node_modules/@vladmandic/human/models';
const humanDest = 'public/models/human';
mkdirSync(humanDest, { recursive: true });
for (const model of ['blazeface', 'facemesh', 'faceres', 'antispoof', 'liveness']) {
  for (const ext of ['json', 'bin']) copyFileSync(`${humanSrc}/${model}.${ext}`, `${humanDest}/${model}.${ext}`);
}
console.log('Human face models copied to public/models/human');
