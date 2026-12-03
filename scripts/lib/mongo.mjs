// Shared by the database scripts: connects to the Atlas cluster with MONGODB_URI (from the environment, or the
// gitignored .dev.vars). `--remote` means the live database ("studio99", as in wrangler.jsonc); otherwise the
// local development database (MONGODB_DB in .dev.vars, default "studio99_dev").
import { readFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';

function devVars() {
  try {
    return Object.fromEntries(readFileSync('.dev.vars', 'utf8').split('\n')
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
  } catch {
    return {};
  }
}

export const LIVE_DB = 'studio99';

export function databaseName(remote) {
  if (remote) return LIVE_DB;
  return process.env.MONGODB_DB || devVars().MONGODB_DB || 'studio99_dev';
}

export async function connect(name) {
  const uri = process.env.MONGODB_URI || devVars().MONGODB_URI;
  if (!uri) {
    console.error('Set MONGODB_URI in .dev.vars (or the environment) to the Atlas connection string.');
    process.exit(1);
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000, appName: 'studio99-scripts' });
  await client.connect();
  return { client, db: client.db(name) };
}

/** The next numeric id for a collection (the same counters the Worker uses). */
export async function nextId(db, name) {
  const r = await db.collection('counters').findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
  return r.seq;
}

/** Makes sure a counter is at least `value`, so ids copied in from elsewhere are never handed out again. */
export async function raiseCounter(db, name, value) {
  await db.collection('counters').updateOne({ _id: name }, { $max: { seq: value } }, { upsert: true });
}
