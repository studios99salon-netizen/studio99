// Proves a backup can be restored: loads it into a brand-new, throwaway Postgres schema, checks every
// document went in and that references between collections still line up, prints counts, then drops it.
// Never touches the live or dev schema.
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { BSON } from 'mongodb'; // backups made before the move to Neon are Extended JSON
import { neon } from '@neondatabase/serverless';
import { connect, devVars, LIVE_DB } from './lib/mongo.mjs';

const [file, flag, into] = process.argv.slice(2);
if (!file || !existsSync(file) || (flag && (flag !== '--into' || !into))) {
  console.error('Usage: npm run db:restore-check -- <backup.json> [--into <schema>]');
  process.exit(1);
}
if (into === LIVE_DB) {
  console.error(`Restore into ${LIVE_DB} by hand, on purpose: restore into another schema, check it, then switch DATABASE_SCHEMA.`);
  process.exit(1);
}
const backup = JSON.parse(JSON.stringify(BSON.EJSON.parse(readFileSync(file, 'utf8'))));
const name = into ?? `studio99_restorecheck_${randomBytes(4).toString('hex')}`;
const { client, db } = await connect(name);
try {
  if (await db.collection('users').countDocuments()) throw new Error(`${name} is not empty`);
  let problems = 0;
  for (const [c, docs] of Object.entries(backup.collections)) {
    const cleaned = docs.map((d) => {
      if (c === 'login_failures' || c === 'services') {
        const { _id: _, ...rest } = d;
        return rest;
      }
      return d;
    });
    for (let i = 0; i < cleaned.length; i += 500) await db.collection(c).insertMany(cleaned.slice(i, i + 500));
    const n = await db.collection(c).countDocuments();
    console.log(`  ${c.padEnd(20)} ${n}`);
    if (n !== cleaned.length) { console.error(`  ${c}: expected ${cleaned.length}`); problems++; }
  }
  const ids = async (c) => new Set(await db.collection(c).distinct('_id'));
  const [users, sites] = await Promise.all([ids('users'), ids('sites')]);
  for (const c of ['attendance', 'requests', 'sessions', 'employee_pay', 'employee_goals']) {
    for (const uid of await db.collection(c).distinct('user_id')) if (!users.has(uid)) { console.error(`  ${c}: unknown person ${uid}`); problems++; }
  }
  for (const sid of await db.collection('users').distinct('site_id')) if (sid !== null && !sites.has(sid)) { console.error(`  users: unknown branch ${sid}`); problems++; }
  console.log(problems ? `Restore check FAILED (${problems} problem(s)).` : `Restore check passed (${backup.database}, exported ${backup.exportedAt}).`);
  if (problems) process.exitCode = 2;
} finally {
  if (!into && /^[a-z0-9_]+$/.test(name)) {
    const uri = process.env.DATABASE_URL || devVars().DATABASE_URL;
    if (uri) await neon(uri).query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
  }
  await client.close();
}
