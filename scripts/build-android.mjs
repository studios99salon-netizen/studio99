// Ship a complete production export. Only authenticated data and update checks require the Worker.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writePackedList } from './build-screens.mjs';

execFileSync('npm', ['run', 'build'], { stdio: 'inherit', env: { ...process.env, NEXT_PUBLIC_BUNDLED: '1' } });
writePackedList();
execFileSync('npx', ['cap', 'sync', 'android'], { stdio: 'inherit' });
for (const file of ['index.html', 'screens.json', 'login/index.html', 'attendance/index.html', '_next/static', 'animations',
  'models/face_landmarker.task', 'mediapipe/vision_wasm_internal.wasm']) {
  if (!existsSync('android/app/src/main/assets/public/' + file)) throw new Error('Missing Android asset ' + file);
}
