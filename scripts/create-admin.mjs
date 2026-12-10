// Creates (or resets) an admin account. People sign in with the username (e.g. "owner") or the email.
//   npm run create-admin -- --username owner --email you@company.com --name "Your Name"          (local dev database)
//   npm run create-admin -- --username owner --email you@company.com --name "Your Name" --remote (live database)
// An account that already has this username, or else this email, gets the new password (and the username).
// To reset only a password: npm run create-admin -- --username owner --remote
// The password is asked for interactively (or read from ADMIN_PASSWORD) so it never lands in shell history.
import { webcrypto as crypto } from 'node:crypto';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { connect, databaseName, nextId } from './lib/mongo.mjs';

const PBKDF2_ITERATIONS = 100_000; // must match worker/crypto.ts

const { values } = parseArgs({
  options: {
    email: { type: 'string' }, username: { type: 'string' }, name: { type: 'string' }, remote: { type: 'boolean', default: false },
    role: { type: 'string', default: 'admin' },
  },
});
const email = values.email?.trim().toLowerCase() || undefined;
const username = values.username?.trim().toLowerCase() || undefined;
const name = values.name?.trim() || undefined;
const role = values.role === 'staff' ? 'staff' : 'admin';
const USAGE = 'Usage: npm run create-admin -- --username owner [--email you@company.com] [--name "Your Name"] [--remote]';
if (!email && !username) {
  console.error(USAGE);
  process.exit(1);
}
if (username && !/^[a-z0-9._-]{3,32}$/.test(username)) { // must match worker/admin.ts
  console.error('A username is 3 to 32 letters, numbers, dots, dashes or underscores');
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
  await users.createIndex({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: 'string' } } });
  const set = {
    password_hash: hex(bits), salt: hex(salt), role, active: true,
    ...(name ? { name } : {}), ...(username ? { username } : {}),
  };
  const existing = (username && await users.findOne({ username })) || (email && await users.findOne({ email }));
  if (existing) {
    if (email && existing.email !== email) set.email = email;
    await users.updateOne({ _id: existing._id }, { $set: set });
    // A password reset signs the account out everywhere, as it does in the dashboard.
    await db.collection('sessions').deleteMany({ user_id: existing._id });
  } else {
    if (!email || !name) {
      console.error(`No account found to update. To make a new one, give --email and --name.\n${USAGE}`);
      process.exit(1);
    }
    await users.insertOne({
      _id: await nextId(db, 'users'), email, username: username ?? null, ...set, created_at: Math.floor(Date.now() / 1000), phone: '',
      site_id: null, managed_site_ids: [], date_of_birth: null,
    });
  }
  const account = await users.findOne(username ? { username } : { email });
  console.log(`${role === 'admin' ? 'Admin' : 'Staff'} account ready (database ${where}).`);
  console.log(`  Sign in with: ${account.username ?? account.email}${account.username ? ` (or ${account.email})` : ''}`);
} finally {
  await client.close();
}
