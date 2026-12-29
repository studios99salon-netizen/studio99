import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

/** The Neon connection string: DATABASE_URL from the environment, or from the gitignored .dev.vars file. */
function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const vars = readFileSync(path.join(import.meta.dirname, '.dev.vars'), 'utf8');
    const m = vars.match(/^DATABASE_URL\s*=\s*"?([^"\n]+)"?/m);
    if (m) return m[1];
  } catch { /* fall through */ }
  throw new Error('Tests need DATABASE_URL (set it in .dev.vars or the environment). They use the studio99_test schema on the dev branch.');
}

/**
 * The Postgres schema these tests empty. Groups that run at the same time each need their own (scripts/test-parallel.mjs).
 * The name must end in "_test": the reset in worker/mongo.ts refuses anything else.
 */
const schema = process.env.TEST_DATABASE_SCHEMA || 'studio99_test';
if (!/^studio99_([a-z0-9_]+_)?test$/.test(schema)) throw new Error(`TEST_DATABASE_SCHEMA must look like studio99_<name>_test, not ${schema}`);

/**
 * The test code (worker/test-code.ts) has a schema of its own with a fixed name. Runs at the same time would empty each
 * other's, so a run with its own schema also gets its own one of these. Only the tests see the changed name.
 */
const CODE_SCHEMA = 'studio99_code_test';
const ownCodeSchema = {
  name: 'own-test-code-schema',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!process.env.TEST_DATABASE_SCHEMA || !id.split('?')[0].endsWith('/worker/test-code.ts')) return;
    if (!code.includes(`'${CODE_SCHEMA}'`)) throw new Error(`worker/test-code.ts no longer names ${CODE_SCHEMA}; update vitest.config.ts`);
    return { code: code.replace(`'${CODE_SCHEMA}'`, `'${schema.replace(/_test$/, '_code_test')}'`), map: null };
  },
};

export default defineConfig({
  plugins: [
    ownCodeSchema,
    cloudflareTest({
      main: './worker/index.ts',
      wrangler: { configPath: './wrangler.jsonc' },
      // Tests default to full server verification; basic-mode tests opt in per request.
      // Every test empties its schema on the isolated dev branch, never touching live studio99.
      miniflare: {
        bindings: {
          FACE_CHECK_MODE: 'verified',
          DATABASE_URL: databaseUrl(),
          DATABASE_SCHEMA: schema,
          MONGODB_DB: schema,
        },
      },
    }),
  ],
  test: {
    include: ['test/**/*.test.{ts,js}'], fileParallelism: false, testTimeout: 60_000, hookTimeout: 60_000,
  },
});
