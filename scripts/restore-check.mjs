// Proves a backup can be restored: loads it into a brand-new, throwaway database on the cluster, checks every
// document went in and that references between collections still line up, prints counts, then drops it.
// Never touches the live or dev database.
//   npm run db:restore-check -- backups/studio99-<timestamp>.json
//   npm run db:restore-check -- backups/studio99-<timestamp>.json --into studio99_restored   (keep the copy)
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { BSON } from 'mongodb';
const { EJSON } = BSON;
import { connect, LIVE_DB } from './lib/mongo.mjs';

const [file, flag, into] = process.argv.slice(2);
if (!file || !existsSync(file) || (flag && (flag !== '--into' || !into))) {
  console.error('Usage: npm run db:restore-check -- <backup.json> [--into <database>]');
  process.exit(1);
}
if (into === LIVE_DB) {
  console.error(`Restore into ${LIVE_DB} by hand, on purpose: restore into another name, check it, then switch MONGODB_DB.`);
  process.exit(1);
}
const backup = EJSON.parse(readFileSync(file, 'utf8'), { relaxed: false });
const name = into ?? `studio99_restorecheck_${randomBytes(4).toString('hex')}`;
const { client, db } = await connect(name);
try {
  if (await db.collection('users').countDocuments()) throw new Error(`${name} is not empty`);
  let problems = 0;
  for (const [c, docs] of Object.entries(backup.collections)) {
    if (docs.length) await db.collection(c).insertMany(docs);
    const n = await db.collection(c).countDocuments();
    console.log(`  ${c.padEnd(20)} ${n}`);
    if (n !== docs.length) { console.error(`  ${c}: expected ${docs.length}`); problems++; }
  }
  // References the Worker relies on: every record points at a person (and branch) that exists.
  const ids = async (c) => new Set(await db.collection(c).distinct('_id'));
  const [users, sites] = await Promise.all([ids('users'), ids('sites')]);
  for (const c of ['attendance', 'requests', 'sessions', 'employee_pay', 'employee_goals']) {
    for (const uid of await db.collection(c).distinct('user_id')) if (!users.has(uid)) { console.error(`  ${c}: unknown person ${uid}`); problems++; }
  }
  for (const sid of await db.collection('users').distinct('site_id')) if (sid !== null && !sites.has(sid)) { console.error(`  users: unknown branch ${sid}`); problems++; }
  console.log(problems ? `Restore check FAILED (${problems} problem(s)).` : `Restore check passed (${backup.database}, exported ${backup.exportedAt}).`);
  if (problems) process.exitCode = 2;
} finally {
  if (!into) await db.dropDatabase();
  await client.close();
}
