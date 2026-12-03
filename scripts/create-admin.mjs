// Creates (or resets) an admin account.
//   npm run create-admin -- --email you@example.com --name "Your Name"          (local dev database)
//   npm run create-admin -- --email you@example.com --name "Your Name" --remote (live database)
// The password is asked for interactively (or read from ADMIN_PASSWORD) so it never lands in shell history.
import { webcrypto as crypto } from 'node:crypto';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { connect, databaseName, nextId } from './lib/mongo.mjs';

const PBKDF2_ITERATIONS = 100_000; // must match worker/crypto.ts

const { values } = parseArgs({
  options: {
    email: { type: 'string' }, name: { type: 'string' }, remote: { type: 'boolean', default: false },
    role: { type: 'string', default: 'admin' },
  },
});
const email = values.email?.trim().toLowerCase();
const name = values.name?.trim();
const role = values.role === 'staff' ? 'staff' : 'admin';
if (!email || !name) {
  console.error('Usage: npm run create-admin -- --email you@example.com --name "Your Name" [--remote]');
  process.exit(1);
}

async function askPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (!rl.muted) rl.output.write(s); };
  const answer = await new Promise((resolve) => {
    rl.question('Password (min 8 characters): ', resolve);
    rl.muted = true;
  });
  rl.close();
  process.stdout.write('\n');
  return answer;
}

const password = await askPassword();
if (password.length < 8) {
  console.error('Password must be at least 8 characters');
  process.exit(1);
}

const hex = (buf) => Buffer.from(buf).toString('hex');
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256);

const where = databaseName(values.remote);
const { client, db } = await connect(where);
try {
  const users = db.collection('users');
  const set = { name, password_hash: hex(bits), salt: hex(salt), role, active: true };
  const existing = await users.findOne({ email });
  if (existing) await users.updateOne({ _id: existing._id }, { $set: set });
  else {
    await users.insertOne({
      _id: await nextId(db, 'users'), email, ...set, created_at: Math.floor(Date.now() / 1000), phone: '', site_id: null,
      managed_site_ids: [], date_of_birth: null,
    });
  }
  console.log(`${role === 'admin' ? 'Admin' : 'Staff'} account ready: ${email} (database ${where})`);
} finally {
  await client.close();
}
