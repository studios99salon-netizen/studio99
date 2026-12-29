// Decides whether a change needs the database tests (ci.yml). They cover the Worker and the files in src that the Worker
// or a test imports, however indirectly. A change made only of other screen files, styles, public files and docs skips
// them. Anything this does not recognise runs them.
//   node scripts/needs-db-tests.mjs <base> [head]     prints the reason; on GitHub it also sets the output "needed"
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** Signing in always gets the full tests, although the Worker imports none of these files. */
const ALWAYS = /^src\/(api\.ts|auth\.tsx|screens\/(Login|Signup)\.tsx)$/;
const SCREEN = /^(src|public|docs)\/|^[^/]+\.md$/;

const isFile = (f) => existsSync(f) && statSync(f).isFile();
const resolve = (from, spec) => {
  const base = path.posix.join(path.posix.dirname(from), spec);
  return [base, ...['.ts', '.tsx', '.js', '.mjs', '.css', '.json', '/index.ts', '/index.tsx'].map((e) => base + e)].find(isFile);
};

/** Every file the Worker and the tests reach through relative imports. */
export function covered() {
  const queue = ['worker', 'test'].flatMap((dir) => readdirSync(dir, { recursive: true }).map((f) => `${dir}/${f}`)).filter((f) => /\.(ts|tsx|js|mjs)$/.test(f));
  const seen = new Set(queue);
  for (const file of queue) {
    if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(/(?:from|import|import\(|require\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const found = resolve(file, spec);
      if (found && !seen.has(found)) { seen.add(found); queue.push(found); }
    }
  }
  return seen;
}

/** The first changed file that needs the tests, or undefined. */
export function reason(changed, tested = covered()) {
  return changed.find((f) => ALWAYS.test(f) || !SCREEN.test(f) || tested.has(f));
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const [base, head = 'HEAD'] = process.argv.slice(2);
  if (!base) throw new Error('Usage: node scripts/needs-db-tests.mjs <base> [head]');
  // Without rename detection a moved file counts as both its old and its new path.
  const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, head], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const why = changed.length ? reason(changed) : '(no changed files found)';
  console.log(why ? `Database tests needed: ${why}` : `Database tests skipped: only screens, styles or docs changed (${changed.length} files)`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `needed=${!!why}\n`);
}
