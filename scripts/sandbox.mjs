import { spawn, spawnSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { validateRules } from '../worker/rules.ts';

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
const database = ['attendance', '--local', '--persist-to', stateDir];
const wrangler = [process.execPath, 'node_modules/wrangler/bin/wrangler.js'];
const password = 'studio99-sandbox-123';
const adminEmail = 'owner@sandbox.test';
const staffEmail = 'employee@sandbox.test';

function run([program, ...args], env = process.env) {
  const result = spawnSync(program, args, { stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} exited with status ${result.status ?? 'unknown'}`);
}

const sqlText = (value) => `'${value.replaceAll("'", "''")}'`;
const seedAccount = (email, name, role) => {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  return `INSERT INTO users (email, name, role, password_hash, salt, site_id)
    SELECT ${sqlText(email)}, ${sqlText(name)}, ${sqlText(role)}, ${sqlText(hash.toString('hex'))},
      ${sqlText(salt.toString('hex'))}, id FROM sites WHERE name = 'Sandbox office' LIMIT 1
    ON CONFLICT(email) DO NOTHING;`;
};

const monthParts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit' }).formatToParts();
const month = ['year', 'month'].map((part) => monthParts.find(({ type }) => type === part).value).join('-');
const locationUpdate = [
  ...(coordinatesProvided ? [`lat = ${lat}`, `lng = ${lng}`] : []),
  ...(values.radius !== undefined ? [`radius_m = ${radius}`] : []),
];

run(['npm', 'run', 'build'], { ...process.env, NEXT_PUBLIC_API_BASE: '', NEXT_PUBLIC_NATIVE_APP: 'false' });
run([...wrangler, 'd1', 'migrations', 'apply', ...database]);
const temporary = mkdtempSync(join(tmpdir(), 'studio99-sandbox-seed-'));
try {
  const seed = join(temporary, 'seed.sql');
  writeFileSync(seed, `
    INSERT INTO sites (name, lat, lng, radius_m)
      SELECT 'Sandbox office', ${lat}, ${lng}, ${radius}
      WHERE NOT EXISTS (SELECT 1 FROM sites WHERE name = 'Sandbox office');
    ${locationUpdate.length ? `UPDATE sites SET ${locationUpdate.join(', ')} WHERE name = 'Sandbox office';` : ''}
    INSERT INTO settings (key, value) VALUES ('timezone', ${sqlText(timezone)}) ON CONFLICT(key) DO NOTHING;
    INSERT INTO settings (key, value) VALUES ('rules', ${sqlText(JSON.stringify(rules))})
      ON CONFLICT(key) DO ${customHours ? 'UPDATE SET value = excluded.value' : 'NOTHING'};
    ${seedAccount(adminEmail, 'Sandbox Owner', 'admin')}
    ${seedAccount(staffEmail, 'Sandbox Employee', 'staff')}
    INSERT INTO employee_compensation (user_id, month, salary_paise, bonus_paise, target_label, target_quantity, completed_quantity)
      SELECT id, ${sqlText(month)}, 2800000, 300000, 'Client appointments', 40, 39 FROM users WHERE email = ${sqlText(staffEmail)}
      ON CONFLICT(user_id, month) DO NOTHING;
  `);
  run([...wrangler, 'd1', 'execute', ...database, '--file', seed]);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

console.log(`\nStudio99 sandbox at http://localhost:${port}
Admin: ${adminEmail}
Employee: ${staffEmail}
Password for both sandbox accounts: ${password}\n`);

const worker = spawn(wrangler[0], [...wrangler.slice(1), 'dev', '--local', '--persist-to', stateDir,
  ...(values['env-file'] ? ['--env-file', values['env-file']] : []),
  '--ip', '127.0.0.1', '--port', port, '--inspector-port', '0'], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => worker.kill(signal));
worker.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
worker.on('exit', (code) => { process.exitCode = code ?? 0; });
