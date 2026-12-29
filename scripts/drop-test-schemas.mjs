// Removes the throwaway schemas one CI run made on Neon's dev branch (scripts/test-parallel.mjs).
//   DATABASE_URL=… node scripts/drop-test-schemas.mjs pr75
import { neon } from '@neondatabase/serverless';

const prefix = process.argv[2] ?? '';
// Only a pull request's or a manual run's own schemas: never studio99, studio99_dev or a shared test schema.
if (!/^(pr|run)\d+$/.test(prefix)) throw new Error('Usage: node scripts/drop-test-schemas.mjs pr<number>|run<id>');
const sql = neon(process.env.DATABASE_URL);
const mine = new RegExp(`^studio99_${prefix}[1-9](_code)?_test$`);
const rows = await sql.query('SELECT schema_name FROM information_schema.schemata');
for (const { schema_name: name } of rows) {
  if (!mine.test(name)) continue;
  await sql.query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
  console.log(`Dropped ${name}`);
}
