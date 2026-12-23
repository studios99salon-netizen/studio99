// Copies every collection from MongoDB Atlas into Neon Postgres (read-only on MongoDB; writes a local JSON backup first).
//   node --experimental-strip-types scripts/copy-mongo-to-neon.mjs                 (studio99_dev -> DATABASE_URL)
//   node --experimental-strip-types scripts/copy-mongo-to-neon.mjs --remote --target-url <main-branch-url>
import { mkdirSync, writeFileSync } from 'node:fs';
import { MongoClient, BSON } from 'mongodb';
import { COLLECTIONS, connect, devVars, LIVE_DB } from './lib/mongo.mjs';

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const replace = args.includes('--replace');
const urlIdx = args.indexOf('--target-url');
const targetUrl = urlIdx >= 0 ? args[urlIdx + 1] : undefined;
const sourceDbName = remote ? LIVE_DB : (process.env.MONGODB_DB || devVars().MONGODB_DB || 'studio99_dev');
const targetSchema = remote ? LIVE_DB : (process.env.DATABASE_SCHEMA || devVars().DATABASE_SCHEMA || 'studio99_dev');

const mongoUri = process.env.MONGODB_URI || devVars().MONGODB_URI;
if (!mongoUri) {
  console.error('MONGODB_URI is required to read the source MongoDB database.');
  process.exit(1);
}

const KEYLESS = new Set(['login_failures', 'services']);

const mongoClient = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 15_000, appName: 'studio99-migrate' });
await mongoClient.connect();
const sourceDb = mongoClient.db(sourceDbName);

try {
  const names = (await sourceDb.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
  const snapshot = {};
  for (const name of names) {
    snapshot[name] = await sourceDb.collection(name).find({}).toArray();
  }

  mkdirSync('backups', { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupFile = `backups/pre-neon-${sourceDbName}-${stamp}.json`;
  writeFileSync(backupFile, BSON.EJSON.stringify({ database: sourceDbName, exportedAt: new Date().toISOString(), collections: snapshot }, { relaxed: false }));
  console.log(`Saved pre-migration MongoDB backup: ${backupFile}`);

  const { db: neonDb } = await connect(targetSchema, targetUrl);
  const unknown = names.filter((n) => !COLLECTIONS.includes(n) && snapshot[n].length);
  if (unknown.length) throw new Error(`No table for: ${unknown.join(', ')}. Nothing was copied.`);
  const filled = [];
  for (const name of COLLECTIONS) if (await neonDb.collection(name).countDocuments({})) filled.push(name);
  if (filled.length && !replace) {
    throw new Error(`Neon schema "${targetSchema}" already holds data (${filled.join(', ')}). Nothing was copied. Add --replace to empty it first.`);
  }

  // Keys in a fixed order, so two copies of a record compare equal however each database stores them.
  const canonical = (v) => (Array.isArray(v) ? v.map(canonical)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
  const print = (d) => JSON.stringify(canonical(d));
  let total = 0;
  for (const name of COLLECTIONS) {
    const col = neonDb.collection(name);
    if (replace) await col.deleteMany({});
    const docs = (snapshot[name] ?? []).map((d) => {
      const plain = JSON.parse(JSON.stringify(d));
      if (KEYLESS.has(name)) delete plain._id;
      return plain;
    });
    // Insert in chunks to keep payloads small.
    for (let i = 0; i < docs.length; i += 100) await col.insertMany(docs.slice(i, i + 100));
    // Every record, field by field. Reads add `id` beside a numeric `_id`; the source has none.
    const copied = (await col.find({}).toArray()).map(({ id, ...d }) => (typeof d._id === 'number' || id === undefined ? d : { id, ...d }));
    const want = docs.map(({ id, ...d }) => (typeof d._id === 'number' || id === undefined ? d : { id, ...d })).map(print).sort();
    const got = copied.map(print).sort();
    if (want.length !== got.length || want.some((w, i) => w !== got[i])) throw new Error(`${name}: the copy differs from MongoDB (${want.length} records there, ${got.length} here)`);
    total += got.length;
    console.log(`  ${name.padEnd(22)} ${String(got.length).padStart(6)} identical`);
  }
  // A counter behind its records would hand out a number already in use.
  // Face records are numbered by their person, so they have none.
  for (const name of COLLECTIONS.filter((n) => n !== 'attendance_faces')) {
    const ids = (snapshot[name] ?? []).map((d) => d._id).filter((id) => typeof id === 'number');
    const seq = Number((snapshot.counters ?? []).find((c) => c._id === name)?.seq ?? 0);
    if (ids.length && Math.max(...ids) > seq) throw new Error(`${name}: its id counter (${seq}) is behind its highest id (${Math.max(...ids)})`);
  }
  console.log(`${total} records checked.`);
  console.log(`Migration complete: MongoDB "${sourceDbName}" -> Neon schema "${targetSchema}".`);
} finally {
  await mongoClient.close();
}
