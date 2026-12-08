// Copies MediaPipe's WebAssembly runtime and the Human face models into public/ so the app (and the Android build)
// can run face checks without loading code or models from a CDN.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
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

// The service worker keeps these files forever under fixed names (public/sw.js), while the code that loads them ships
// fresh with each build. Its cache is named after a hash of the files, so new files (a package update) get a new
// cache and phones stop pairing new code with an old runtime. The hash only changes when the files do.
// Dotfiles (.DS_Store) are skipped so every machine gets the same name.
const files = (dir) => readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.')).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : [p];
});
const hash = createHash('sha256');
for (const file of [...files('public/mediapipe'), ...files('public/models')].sort()) {
  hash.update(file.split(path.sep).join('/')).update('\0').update(readFileSync(file)).update('\0');
}
const cacheName = `studio99-model-${hash.digest('hex').slice(0, 12)}`;
const sw = readFileSync('public/sw.js', 'utf8');
const MODEL_CACHE_RE = /^const MODEL_CACHE = '[^']*';$/m;
if (!MODEL_CACHE_RE.test(sw)) throw new Error('public/sw.js no longer declares MODEL_CACHE on its own line');
const stamped = sw.replace(MODEL_CACHE_RE, `const MODEL_CACHE = '${cacheName}';`);
if (stamped !== sw) {
  writeFileSync('public/sw.js', stamped);
  console.log(`Face model cache renamed to ${cacheName} in public/sw.js`);
}
