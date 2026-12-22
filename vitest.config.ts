import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { buildSync } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

/** The Atlas connection string: MONGODB_URI from the environment, or from the gitignored .dev.vars file. */
function mongoUri(): string {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  try {
    const vars = readFileSync(path.join(import.meta.dirname, '.dev.vars'), 'utf8');
    const m = vars.match(/^MONGODB_URI\s*=\s*"?([^"\n]+)"?/m);
    if (m) return m[1];
  } catch { /* fall through */ }
  throw new Error('Tests need MONGODB_URI (set it in .dev.vars or the environment). They use the studio99_test database.');
}

/**
 * The test runner loads node_modules file by file and resolves the driver's require("bson") back to the driver's own
 * lib/bson.js, recursing forever. Production is bundled by Wrangler and is unaffected; for tests the driver is
 * bundled into one CommonJS file (Node built-ins left to the runtime's nodejs_compat).
 */
function mongoBundle(): string {
  const out = path.join(import.meta.dirname, 'node_modules/.cache/mongodb-test/mongodb.cjs');
  buildSync({
    entryPoints: [path.join(import.meta.dirname, 'node_modules/mongodb/lib/index.js')],
    bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'error',
    // Optional add-ons the driver loads only when configured; none are used here.
    external: ['kerberos', '@mongodb-js/zstd', '@aws-sdk/credential-providers', 'gcp-metadata', 'snappy', 'socks', 'aws4', 'mongodb-client-encryption'],
  });
  return out;
}

export default defineConfig({
  // The test runner resolves the driver's require("bson") to the driver's own lib/bson.js (same base name) and
  // recurses forever; point it at the real bson package instead.
  // Tests load the MongoDB driver as one pre-built file (see mongoBundle).
  resolve: { alias: [{ find: /^mongodb$/, replacement: mongoBundle() }] },
  plugins: [
    cloudflareTest({
      main: './worker/index.ts',
      wrangler: { configPath: './wrangler.jsonc' },
      // Tests default to full server verification; basic-mode tests opt in per request.
      // Every test empties studio99_test, so it must never point at the app's own database.
      miniflare: { bindings: { FACE_CHECK_MODE: 'verified', MONGODB_URI: mongoUri(), MONGODB_DB: 'studio99_test' } },
    }),
  ],
  // One shared test database, so test files run one after another.
  test: {
    include: ['test/**/*.test.{ts,js}'], fileParallelism: false, testTimeout: 90_000, hookTimeout: 60_000,
  },
});
