// Runs the database tests in groups at the same time. Each group empties its own Postgres schema on Neon's dev branch
// (studio99_<prefix><n>_test), so groups never touch each other's data. Two runs must not share a prefix at once.
//   npm run test:parallel                    (prefix "local")
//   npm run test:parallel -- --prefix pr75   (CI: one prefix per pull request, removed by drop-test-schemas.mjs)
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { prefix: { type: 'string', default: 'local' } } });
if (!/^[a-z0-9]+$/.test(values.prefix)) throw new Error('--prefix may hold only a-z and 0-9');

/** Balanced by how long each file takes. A file not named here runs with the last group, so a new one is never skipped. */
const GROUPS = [
  ['api.test.ts'],
  ['engines.test.ts'],
  ['invoices.test.ts', 'consent.test.ts'],
  ['employees.test.ts', 'erase.test.ts'],
  ['backend.test.ts', 'messages.test.ts'],
  ['dingg.test.ts', 'history.test.ts', 'calendar.test.ts'],
];
const files = readdirSync('test').filter((f) => /\.test\.(ts|js)$/.test(f));
const named = new Set(GROUPS.flat());
for (const f of named) if (!files.includes(f)) throw new Error(`test/${f} is gone; update scripts/test-parallel.mjs`);
GROUPS.at(-1).push(...files.filter((f) => !named.has(f)));

const started = Date.now();
const codes = await Promise.all(GROUPS.map((group, i) => new Promise((resolve) => {
  const child = spawn('npx', ['vitest', 'run', ...group.map((f) => `test/${f}`)], {
    env: { ...process.env, TEST_DATABASE_SCHEMA: `studio99_${values.prefix}${i + 1}_test` },
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  child.on('close', (code) => {
    console.log(`\n=== ${group.join(', ')}: ${code === 0 ? 'passed' : 'FAILED'} after ${Math.round((Date.now() - started) / 1000)}s\n${output}`);
    resolve(code ?? 1);
  });
})));
// Not process.exit(): on GitHub that cuts off output still being written, hiding the failure.
process.exitCode = codes.some((c) => c !== 0) ? 1 : 0;
