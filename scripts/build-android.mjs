import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

if (existsSync('.env.android')) process.loadEnvFile('.env.android');
const apiBase = process.env.NEXT_PUBLIC_API_BASE || process.env.VITE_API_BASE;
if (!apiBase || !/^https:\/\//.test(apiBase)) {
  console.error('Set NEXT_PUBLIC_API_BASE in .env.android to your deployed HTTPS Worker URL before building Android.');
  process.exit(1);
}
const env = { ...process.env, NEXT_PUBLIC_API_BASE: apiBase, NEXT_PUBLIC_NATIVE_APP: 'true' };
for (const args of [['run', 'build'], ['exec', 'cap', 'sync', 'android']]) {
  const result = spawnSync('npm', args, { env, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
