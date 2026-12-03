// Exports the MongoDB database to backups/<database>-<timestamp>.json (Extended JSON, one entry per collection).
//   npm run db:backup            (live database)
//   npm run db:backup -- --local (local development database)
// Backups contain personal data (names, emails, locations). Keep them private; backups/ is git-ignored.
// Atlas also keeps its own snapshots on paid clusters; this file is the copy you hold yourself.
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { BSON } from 'mongodb';
const { EJSON } = BSON;
import { connect, databaseName } from './lib/mongo.mjs';

const local = process.argv.includes('--local');
const name = databaseName(!local);
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
mkdirSync('backups', { recursive: true });
const file = `backups/${name}-${stamp}.json`;
const { client, db } = await connect(name);
try {
  const collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
  const data = {};
  for (const c of collections) data[c] = await db.collection(c).find({}).toArray();
  writeFileSync(file, EJSON.stringify({ database: name, exportedAt: new Date().toISOString(), collections: data }, { relaxed: false }));
  console.log(`Backup written: ${file} (${(statSync(file).size / 1024).toFixed(1)} KB)`);
  for (const c of collections) console.log(`  ${c.padEnd(20)} ${data[c].length}`);
  console.log(`Verify it restores cleanly: npm run db:restore-check -- ${file}`);
} finally {
  await client.close();
}
