// Local development only: creates test accounts and a test location in the LOCAL database.
//   admin@studio99.test / dev-admin-123   (admin)
//   staff@studio99.test / dev-staff-123   (staff)
import { execFileSync } from 'node:child_process';

const run = (args, env = {}) => execFileSync('npm', ['run', '--silent', ...args], { stdio: 'inherit', env: { ...process.env, ...env } });
run(['db:migrate:local']);
run(['create-admin', '--', '--email', 'admin@studio99.test', '--name', 'Dev Admin'], { ADMIN_PASSWORD: 'dev-admin-123' });
run(['create-admin', '--', '--email', 'staff@studio99.test', '--name', 'Dev Staff'], { ADMIN_PASSWORD: 'dev-staff-123' });
execFileSync('npx', ['wrangler', 'd1', 'execute', 'attendance', '--local', '--command',
  "UPDATE users SET role = 'staff' WHERE email = 'staff@studio99.test'; " +
  "INSERT INTO sites (name, lat, lng, radius_m) SELECT 'Test office', 12.9716, 77.5946, 150 WHERE NOT EXISTS (SELECT 1 FROM sites);"],
  { stdio: ['ignore', 'ignore', 'inherit'] });
console.log('Local test data ready.');
