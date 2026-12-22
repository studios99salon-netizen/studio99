import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

mkdirSync('out', { recursive: true });
const frontend = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--turbopack', '--hostname', '127.0.0.1', '--port', '5173', ...process.argv.slice(2)], { stdio: 'inherit' });
const backend = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--config', 'wrangler.jsonc', '--ip', '127.0.0.1', '--port', '8787', '--inspector-port', '0'], { stdio: 'inherit' });
// The phone app and the dashboard each have their own stylesheet.
const styles = [['src/styles.css', 'src/generated.css'], ['src/screens/dashboard/dashboard.css', 'src/dashboard.generated.css']].map(([input, output]) =>
  spawn(process.execPath, ['node_modules/@tailwindcss/cli/dist/index.mjs', '-i', input, '-o', output, '--watch=always', '--minify'], { stdio: 'inherit' }));
const children = [frontend, backend, ...styles];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
for (const child of children) {
  child.on('error', (error) => { console.error(error.message); stop(1); });
  child.on('exit', (code) => stop(code ?? 0));
}
