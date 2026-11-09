// Proves a backup can be restored: loads it into a brand-new, throwaway local database, runs SQLite's
// integrity and foreign-key checks and prints row counts. Never touches the live or dev database.
//   npm run db:restore-check -- backups/attendance-live-<timestamp>.sql
//   npm run db:restore-check -- backups/attendance-live-<timestamp>.sql --write restorable.sql
// --write saves the reordered SQL, ready for `wrangler d1 execute <db> --remote --file restorable.sql`.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [file, flag, outFile] = process.argv.slice(2);
if (!file || !existsSync(file) || (flag && (flag !== '--write' || !outFile))) {
  console.error('Usage: npm run db:restore-check -- <backup.sql> [--write <restorable.sql>]');
  process.exit(1);
}

/** Splits SQL into statements, respecting quoted text (which may contain ';' or newlines). */
function statements(sql) {
  const out = [];
  let start = 0, quote = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      if (ch === quote) { if (sql[i + 1] === quote) i++; else quote = null; }
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === ';') { const s = sql.slice(start, i + 1).trim(); if (s) out.push(s); start = i + 1; }
  }
  const tail = sql.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

// D1 exports tables in creation order, so a row can reference a table created later (users.site_id → sites).
// Create every table first, then load rows, then build indexes; defer foreign keys to the end.
const all = statements(readFileSync(file, 'utf8'));
const isTable = (s) => /^CREATE TABLE/i.test(s);
const isData = (s) => /^(INSERT|DELETE FROM sqlite_sequence|UPDATE sqlite_sequence)/i.test(s);
const isPragma = (s) => /^PRAGMA/i.test(s);
const ordered = [
  'PRAGMA defer_foreign_keys = true;',
  ...all.filter(isTable),
  ...all.filter(isData),
  ...all.filter((s) => !isTable(s) && !isData(s) && !isPragma(s)),
].join('\n');
if (outFile) writeFileSync(outFile, ordered);

const dir = mkdtempSync(join(tmpdir(), 'studio99-restore-'));
const d1 = (...args) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'attendance', '--local', '--persist-to', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
try {
  const prepared = join(dir, 'restore.sql');
  writeFileSync(prepared, ordered);
  d1('--file', prepared);
  // Older backups predate some tables, so count only the ones this backup contains.
  const present = new Set(JSON.parse(d1('--json', '--command', "SELECT name FROM sqlite_master WHERE type = 'table'"))[0].results.map((r) => r.name));
  const tables = ['users', 'sites', 'attendance', 'requests', 'tasks', 'audit_log'].filter((t) => present.has(t));
  const result = JSON.parse(d1('--json', '--command', `PRAGMA quick_check; PRAGMA foreign_key_check; SELECT ${tables.map((t) => `(SELECT COUNT(*) FROM ${t}) AS ${t}`).join(', ')};`));
  const integrity = result[0].results[0]?.quick_check;
  const broken = result[1].results.length;
  const counts = result[2].results[0];
  console.log(`Statements: ${all.length}. Integrity: ${integrity}. Broken references: ${broken}.`);
  for (const t of tables) console.log(`  ${t.padEnd(11)} ${counts[t]}`);
  if (integrity !== 'ok' || broken) process.exit(2);
  console.log(outFile ? `Restore check passed. Restorable SQL written to ${outFile}.` : 'Restore check passed.');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
