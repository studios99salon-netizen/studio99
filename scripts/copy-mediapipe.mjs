// Copies MediaPipe's WebAssembly runtime into public/ so the app (and the Android build)
// can run face detection without loading code from a CDN.
import { copyFileSync, mkdirSync } from 'node:fs';
const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dest = 'public/mediapipe';
mkdirSync(dest, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(`${src}/${f}`, `${dest}/${f}`);
console.log('MediaPipe runtime copied to public/mediapipe');
