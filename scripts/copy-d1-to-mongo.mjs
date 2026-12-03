// One-time move of the old Cloudflare D1 data into MongoDB.
//   npm run db:copy-from-d1                              live D1 → studio99_dev (a dry run you can inspect)
//   npm run db:copy-from-d1 -- --to studio99             live D1 → the live MongoDB database (the cutover)
//   npm run db:copy-from-d1 -- --from local              local D1 (.wrangler) instead of the live one
//   add --replace to empty the target database first
// Reads D1 with `wrangler d1 execute --json` (read-only), keeps every id, and prints row counts on both sides.
// Selfies and face photos stay in R2; only their keys move.
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { connect, databaseName, raiseCounter } from './lib/mongo.mjs';

const { values } = parseArgs({
  options: {
    from: { type: 'string', default: 'remote' }, to: { type: 'string' }, replace: { type: 'boolean', default: false },
  },
});
if (values.from !== 'remote' && values.from !== 'local') {
  console.error('--from must be remote or local');
  process.exit(1);
}
const target = values.to ?? databaseName(false);

function d1(sql) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'attendance', `--${values.from}`, '--json', '--command', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 512 * 1024 * 1024 });
  return JSON.parse(out)[0].results;
}

const present = new Set(d1("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name));
const rows = (table) => (present.has(table) ? d1(`SELECT * FROM ${table}`) : []);

console.log(`Reading the ${values.from} D1 database...`);
const t = Object.fromEntries([
  'users', 'site_managers', 'sessions', 'login_failures', 'sites', 'settings', 'attendance', 'requests', 'tasks',
  'audit_log', 'idempotency_keys', 'employee_invites', 'attendance_faces', 'attendance_liveness', 'employee_pay',
  'employee_targets', 'employee_goals',
].map((name) => [name, rows(name)]));

/** Numeric `id` becomes `_id` (the Worker returns it as `id` again). */
const withId = ({ id, ...rest }) => ({ _id: id, ...rest });

const managed = new Map();
for (const m of t.site_managers) managed.set(m.user_id, [...(managed.get(m.user_id) ?? []), m.site_id]);

const targetsByMonth = new Map();
for (const row of [...t.employee_targets].sort((a, b) => a.position - b.position || a.id - b.id)) {
  const key = `${row.user_id}:${row.month}`;
  targetsByMonth.set(key, [...(targetsByMonth.get(key) ?? []), {
    label: row.label, target_quantity: row.target_quantity, completed_quantity: row.completed_quantity, bonus_paise: row.bonus_paise,
  }]);
}
const orphanTargets = [...targetsByMonth.keys()].filter((key) => !t.employee_pay.some((p) => `${p.user_id}:${p.month}` === key)).length;

const docs = {
  users: t.users.map((u) => ({
    ...withId(u), active: !!u.active, phone: u.phone ?? '', site_id: u.site_id ?? null,
    managed_site_ids: managed.get(u.id) ?? [], date_of_birth: u.date_of_birth ?? null,
  })),
  sessions: t.sessions.map(({ token_hash, ...s }) => ({ _id: token_hash, ...s })),
  login_failures: t.login_failures,
  sites: t.sites.map(withId),
  settings: t.settings.map(({ key, value }) => ({ _id: key, value })),
  attendance: t.attendance.map((a) => ({
    ...withId(a), checked_out_at: a.checked_out_at ?? null, checkout_photo_key: a.checkout_photo_key ?? null,
    corrected_at: a.corrected_at ?? null, source: a.source ?? 'selfie',
  })),
  requests: t.requests.map(withId),
  tasks: t.tasks.map(withId),
  audit_log: t.audit_log.map(withId),
  idempotency_keys: t.idempotency_keys.map((k) => ({ _id: `${k.user_id}:${k.key}`, ...k })),
  employee_invites: t.employee_invites.map((i) => ({ _id: i.email, ...i })),
  attendance_faces: t.attendance_faces.map((f) => ({ _id: f.user_id, model: 'sface', photo_key: null, enrolled_at: null, ...f })),
  attendance_liveness: t.attendance_liveness.map((l) => ({ _id: l.user_id, ...l, claimed: !!l.claimed })),
  employee_pay: t.employee_pay.map((p) => ({
    _id: `${p.user_id}:${p.month}`, user_id: p.user_id, month: p.month, salary_paise: p.salary_paise,
    targets: targetsByMonth.get(`${p.user_id}:${p.month}`) ?? [],
  })),
  employee_goals: t.employee_goals.map(withId),
};

const { client, db } = await connect(target);
try {
  const existing = await db.collection('users').countDocuments();
  if (existing && !values.replace) {
    console.error(`${target} already has ${existing} people. Add --replace to empty it first.`);
    process.exit(1);
  }
  if (values.replace) {
    for (const name of [...Object.keys(docs), 'counters']) await db.collection(name).deleteMany({});
  }
  console.log(`Writing to MongoDB database ${target}:`);
  for (const [name, list] of Object.entries(docs)) {
    if (list.length) await db.collection(name).insertMany(list, { ordered: true });
    const stored = await db.collection(name).countDocuments();
    console.log(`  ${name.padEnd(20)} ${String(list.length).padStart(6)} copied, ${String(stored).padStart(6)} stored`);
    if (stored !== list.length) throw new Error(`${name}: expected ${list.length}, found ${stored}`);
  }
  // New ids continue after the copied ones.
  for (const name of ['users', 'sites', 'attendance', 'requests', 'tasks', 'audit_log', 'employee_goals']) {
    const max = Math.max(0, ...docs[name].map((d) => d._id));
    await raiseCounter(db, name, max);
  }
  if (orphanTargets) console.log(`Skipped ${orphanTargets} month(s) of targets with no salary set (the app never showed them).`);
  console.log(`Done. ${t.site_managers.length} branch-manager link(s) were folded into users.managed_site_ids.`);
} finally {
  await client.close();
}
