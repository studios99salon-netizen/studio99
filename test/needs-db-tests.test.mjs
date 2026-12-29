import assert from 'node:assert/strict';
import test from 'node:test';
import { covered, reason } from '../scripts/needs-db-tests.mjs';

const tested = covered();
const needs = (...files) => !!reason(files, tested);

test('screens, styles, public files and docs skip the database tests', () => {
  assert.equal(needs('src/screens/Curtain.tsx', 'src/components/AppGate.tsx', 'src/styles.css', 'public/landing/girl.webp', 'docs/runbook.md', 'README.md'), false);
});

test('the server, what it imports, sign-in and settings run them', () => {
  for (const file of ['worker/index.ts', 'worker/new-file.ts', 'src/invoices.ts', 'src/pay-rules.ts', 'src/consent.ts', 'src/auth.tsx', 'src/screens/Login.tsx',
    'test/api.test.ts', 'package-lock.json', 'wrangler.jsonc', 'scripts/test-parallel.mjs', '.github/workflows/ci.yml']) assert.equal(needs(file), true, file);
});

test('one server file among screens is enough', () => assert.equal(needs('src/styles.css', 'worker/geo.ts'), true));
