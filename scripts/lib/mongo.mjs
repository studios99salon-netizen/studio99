// Shared by the database scripts: connects to Neon Postgres with DATABASE_URL (from the environment, or .dev.vars).
// `--remote` targets the live schema ("studio99" on DATABASE_URL_LIVE || DATABASE_URL); otherwise the local
// development schema (DATABASE_SCHEMA in .dev.vars, default "studio99_dev").
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND' || !/^\\.\\.?\\//.test(specifier) || /\\.[cm]?[jt]s$/.test(specifier)) throw err;
    return next(specifier + '.ts', context);
  }
}`)}`);

export const { COLLECTIONS, mongo } = await import('../../worker/mongo.ts');

export function devVars() {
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
  const vars = devVars();
  return process.env.DATABASE_SCHEMA || vars.DATABASE_SCHEMA || process.env.MONGODB_DB || vars.MONGODB_DB || 'studio99_dev';
}

export async function connect(name, explicitUrl) {
  const vars = devVars();
  const uri = explicitUrl
    || (name === LIVE_DB ? (process.env.DATABASE_URL_LIVE || vars.DATABASE_URL_LIVE) : undefined)
    || process.env.DATABASE_URL
    || vars.DATABASE_URL;
  if (!uri) {
    console.error('Set DATABASE_URL in .dev.vars (or the environment) to the Neon connection string.');
    process.exit(1);
  }
  const m = mongo({ DATABASE_URL: uri, DATABASE_SCHEMA: name, MONGODB_DB: name }, { untracked: true });
  await m.ping();
  const wrapCollection = (colName) => {
    const col = m.collection(colName);
    return {
      findOne: (f = {}) => col.findOne(f),
      find: (f = {}, opts) => ({
        toArray: () => col.find(f, opts),
      }),
      countDocuments: (f = {}) => col.count(f),
      distinct: (field, f = {}) => col.distinct(field, f),
      insertOne: (doc) => col.insertOne(doc),
      insertMany: (docs) => col.insertMany(docs),
      updateOne: async (f, u, opts) => {
        if (u.$setOnInsert) {
          const existing = await col.findOne(f);
          if (existing) {
            return u.$set ? col.updateOne(f, { $set: u.$set }) : { changes: 0 };
          }
          return col.replaceOne(f, { ...(f._id !== undefined ? { _id: f._id } : {}), ...u.$setOnInsert, ...(u.$set ?? {}) }, { upsert: true });
        }
        return col.updateOne(f, u, opts);
      },
      replaceOne: (f, doc, opts) => col.replaceOne(f, doc, opts),
      deleteMany: (f = {}) => col.deleteMany(f),
      createIndex: async () => {},
    };
  };
  const db = {
    collection: wrapCollection,
    dump: () => m.dump(),
    listCollections: () => ({
      toArray: async () => COLLECTIONS.map((n) => ({ name: n })),
    }),
  };
  return { client: { close: async () => {} }, db, raw: m };
}

export async function nextId(db, name) {
  const col = db.collection('counters');
  const cur = await col.findOne({ _id: name });
  const seq = Number(cur?.seq ?? 0) + 1;
  await col.replaceOne({ _id: name }, { _id: name, seq }, { upsert: true });
  return seq;
}

export async function raiseCounter(db, name, value) {
  const col = db.collection('counters');
  const cur = await col.findOne({ _id: name });
  if (!cur || Number(cur.seq ?? 0) < value) {
    await col.replaceOne({ _id: name }, { _id: name, seq: value }, { upsert: true });
  }
}
