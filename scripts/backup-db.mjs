// Exports the attendance database to backups/attendance-<where>-<timestamp>.sql.
//   npm run db:backup            (live database)
//   npm run db:backup -- --local (local development database)
// Backups contain personal data (names, emails, locations). Keep them private; backups/ is git-ignored.
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';

const local = process.argv.includes('--local');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
mkdirSync('backups', { recursive: true });
const file = `backups/attendance-${local ? 'local' : 'live'}-${stamp}.sql`;
execFileSync('npx', ['wrangler', 'd1', 'export', 'attendance', local ? '--local' : '--remote', '--output', file], { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`Backup written: ${file} (${(statSync(file).size / 1024).toFixed(1)} KB)`);
console.log(`Verify it restores cleanly: npm run db:restore-check -- ${file}`);
