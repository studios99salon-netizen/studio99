// Local development only: creates test accounts and a test location in the development database (studio99_dev).
//   admin@studio99.test / dev-admin-123   (admin)
//   staff@studio99.test / dev-staff-123   (staff)
import { execFileSync } from 'node:child_process';
import { connect, databaseName, LIVE_DB, nextId } from './lib/mongo.mjs';

const where = databaseName(false);
if (where === LIVE_DB) {
  console.error(`Refusing to seed test data into the live database (${LIVE_DB}). Set MONGODB_DB in .dev.vars.`);
  process.exit(1);
}
const run = (args, env = {}) => execFileSync('npm', ['run', '--silent', ...args], { stdio: 'inherit', env: { ...process.env, ...env } });
run(['create-admin', '--', '--email', 'admin@studio99.test', '--name', 'Tester Admin'], { ADMIN_PASSWORD: 'dev-admin-123' });
run(['create-admin', '--', '--email', 'staff@studio99.test', '--name', 'Tester Staff', '--role', 'staff'], { ADMIN_PASSWORD: 'dev-staff-123' });

const { client, db } = await connect(where);
try {
  if (!await db.collection('sites').countDocuments()) {
    await db.collection('sites').insertOne({ _id: await nextId(db, 'sites'), name: 'Test office', lat: 12.9716, lng: 77.5946, radius_m: 150 });
  }
} finally {
  await client.close();
}
console.log(`Local test data ready in ${where}.`);
