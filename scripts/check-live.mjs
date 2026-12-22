// Checks that the live site works: the database and photo storage answer, and the pages people open load.
//   node scripts/check-live.mjs                  (is the live site healthy?)
//   node scripts/check-live.mjs --build <id>     (and is it serving this build? The id is `git rev-parse --short=12 HEAD`)
//   node scripts/check-live.mjs --tries 12       (try again every 10 seconds, up to this many times)
// Exits 0 when everything passes and 1 when it does not. Used by the Deploy and Roll back workflows.
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { build: { type: 'string' }, tries: { type: 'string', default: '1' }, site: { type: 'string', default: 'https://dashboard.salon99.studio' } } });
const get = (path) => fetch(`${values.site}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });

async function problems() {
  const page = async (path) => {
    const res = await get(path);
    return res.ok && (await res.text()).includes('<html') ? null : `${path} did not load (HTTP ${res.status})`;
  };
  const checks = [
    async () => {
      const res = await get('/api/health?deep');
      return res.ok ? null : `health check failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`;
    },
    () => page('/'), () => page('/login/'), () => page('/dashboard/'),
    async () => {
      if (!values.build) return null;
      const { build } = await (await get('/version.json')).json();
      return build === values.build ? null : `the live build is ${build}, not ${values.build}`;
    },
  ];
  const results = await Promise.all(checks.map((check) => check().catch((e) => String(e))));
  return results.filter(Boolean);
}

const tries = Math.max(1, Number(values.tries) || 1);
let found = [];
for (let i = 1; i <= tries; i++) {
  found = await problems();
  if (!found.length) { console.log(`${values.site} is healthy${values.build ? ` on build ${values.build}` : ''}.`); process.exit(0); }
  console.log(`Try ${i} of ${tries}: ${found.join('; ')}`);
  if (i < tries) await new Promise((r) => setTimeout(r, 10_000));
}
process.exit(1);
