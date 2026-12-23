// Exports the Neon Postgres database schema to backups/<schema>-<timestamp>.json.
//   npm run db:backup            (live schema)
//   npm run db:backup -- --local (local development schema)
// Backups contain personal data (names, emails, locations). Keep them private; backups/ is git-ignored.
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { connect, databaseName } from './lib/mongo.mjs';

const local = process.argv.includes('--local');
const name = databaseName(!local);
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
mkdirSync('backups', { recursive: true });
const file = `backups/${name}-${stamp}.json`;
const { client, db } = await connect(name);
try {
  const { json, counts } = await db.dump();
  writeFileSync(file, json);
  console.log(`Backup written: ${file} (${(statSync(file).size / 1024).toFixed(1)} KB)`);
  for (const [c, n] of Object.entries(counts)) console.log(`  ${c.padEnd(20)} ${n}`);
  console.log(`Verify it restores cleanly: npm run db:restore-check -- ${file}`);
} finally {
  await client.close();
}
