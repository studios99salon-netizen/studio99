import { spawn, spawnSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { register } from 'node:module';
import { parseArgs } from 'node:util';

// Worker modules import each other without extensions (bundler style); let Node's type stripping find the .ts file.
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND' || !/^\\.\\.?\\//.test(specifier) || /\\.[cm]?[jt]s$/.test(specifier)) throw err;
    return next(specifier + '.ts', context);
  }
}`)}`);
const { validateRules } = await import('../worker/rules.ts');
const { connect, nextId } = await import('./lib/mongo.mjs');

const { values } = parseArgs({ options: {
  lat: { type: 'string' }, lng: { type: 'string' }, radius: { type: 'string' },
  'shift-start': { type: 'string' }, 'shift-end': { type: 'string' },
  port: { type: 'string', default: '5299' },
  'persist-to': { type: 'string', default: '.wrangler/employee-sandbox' },
  'env-file': { type: 'string' },
} });
const coordinatesProvided = values.lat !== undefined || values.lng !== undefined;
const lat = Number(values.lat ?? 12.9716);
const lng = Number(values.lng ?? 77.5946);
const radius = Number(values.radius ?? 150);
if (coordinatesProvided && (values.lat === undefined || values.lng === undefined || !values.lat.trim() || !values.lng.trim())) {
  throw new Error('Pass both --lat and --lng to change the sandbox work location.');
}
if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) {
  throw new Error('Enter valid latitude and longitude.');
}
if (!Number.isInteger(radius) || radius < 20 || radius > 5000) {
  throw new Error('Radius must be a whole number between 20 and 5000 metres.');
}
const rules = validateRules({ shiftStart: values['shift-start'], shiftEnd: values['shift-end'] });
const customHours = values['shift-start'] !== undefined || values['shift-end'] !== undefined;

const port = values.port;
if (!/^\d{1,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new Error('Choose a port from 1024 to 65535.');
const timezone = 'Asia/Kolkata';
const stateDir = values['persist-to'];
// Its own database on the Atlas cluster; photos stay in local R2 under --persist-to.
const SANDBOX_DB = 'studio99_sandbox';
const wrangler = [process.execPath, 'node_modules/wrangler/bin/wrangler.js'];
const password = 'studio99-sandbox-123';
const adminEmail = 'owner@sandbox.test';
const staffEmail = 'employee@sandbox.test';

function run([program, ...args], env = process.env) {
  const result = spawnSync(program, args, { stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} exited with status ${result.status ?? 'unknown'}`);
}

const account = (email, name, role, siteId) => {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  return {
    email, name, role, password_hash: hash.toString('hex'), salt: salt.toString('hex'), active: true,
    created_at: Math.floor(Date.now() / 1000), phone: '', site_id: siteId, managed_site_ids: [], date_of_birth: null,
  };
};

const monthParts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit' }).formatToParts();
const month = ['year', 'month'].map((part) => monthParts.find(({ type }) => type === part).value).join('-');

run(['npm', 'run', 'build'], { ...process.env, NEXT_PUBLIC_API_BASE: '' });
const { client, db } = await connect(SANDBOX_DB);
try {
  const sites = db.collection('sites');
  let site = await sites.findOne({ name: 'Sandbox office' });
  if (!site) {
    site = { _id: await nextId(db, 'sites'), name: 'Sandbox office', lat, lng, radius_m: radius };
    await sites.insertOne(site);
  } else {
    const update = { ...(coordinatesProvided ? { lat, lng } : {}), ...(values.radius !== undefined ? { radius_m: radius } : {}) };
    if (Object.keys(update).length) await sites.updateOne({ _id: site._id }, { $set: update });
  }
  const settings = db.collection('settings');
  await settings.updateOne({ _id: 'timezone' }, { $setOnInsert: { value: timezone } }, { upsert: true });
  await settings.updateOne({ _id: 'rules' }, customHours ? { $set: { value: JSON.stringify(rules) } } : { $setOnInsert: { value: JSON.stringify(rules) } }, { upsert: true });
  const users = db.collection('users');
  for (const [email, name, role] of [[adminEmail, 'Sandbox Owner', 'admin'], [staffEmail, 'Sandbox Employee', 'staff']]) {
    if (!await users.findOne({ email })) await users.insertOne({ _id: await nextId(db, 'users'), ...account(email, name, role, site._id) });
  }
  const staff = await users.findOne({ email: staffEmail });
  await db.collection('employee_pay').updateOne({ _id: `${staff._id}:${month}` }, {
    $setOnInsert: {
      user_id: staff._id, month, salary_paise: 2800000,
      targets: [{ label: 'Client appointments', target_quantity: 40, completed_quantity: 39, bonus_paise: 300000 }],
    },
  }, { upsert: true });
} finally {
  await client.close();
}

console.log(`\nStudio99 sandbox at http://localhost:${port}
Admin: ${adminEmail}
Employee: ${staffEmail}
Password for both sandbox accounts: ${password}\n`);

const worker = spawn(wrangler[0], [...wrangler.slice(1), 'dev', '--local', '--persist-to', stateDir, '--var', `MONGODB_DB:${SANDBOX_DB}`, '--var', `DATABASE_SCHEMA:${SANDBOX_DB}`,
  ...(values['env-file'] ? ['--env-file', values['env-file']] : []),
  '--ip', '127.0.0.1', '--port', port, '--inspector-port', '0'], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => worker.kill(signal));
worker.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
worker.on('exit', (code) => { process.exitCode = code ?? 0; });
