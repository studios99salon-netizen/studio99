// Downloads the Android app's published screens the way a phone does and compares each file with its hash. A phone refuses
// the whole update if one file differs, for example because Cloudflare added a script to a page on its way out.
//   node scripts/check-screens.mjs [origin]
import { createHash } from 'node:crypto';
import { extname } from 'node:path';

const ORIGIN = process.argv[2] ?? 'https://dashboard.salon99.studio';
// Asking for text/html, as Android does, is what makes Cloudflare treat a file as a page to change.
const get = async (path) => {
  const response = await fetch(`${ORIGIN}/app-screens/${path}`, { headers: { Accept: 'text/html, */*; q=0.2' }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
};

const { id, files } = JSON.parse(JSON.parse(await get('manifest.json')).list);
const waiting = [...new Map(Object.entries(files).map(([name, sha]) => [sha + extname(name), [name, sha]]))];
const total = waiting.length;
const bad = [];
await Promise.all(Array.from({ length: 12 }, async () => {
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const [path, [name, sha]] = next;
    for (let attempt = 1; ; attempt++) {
      let problem;
      try { if (createHash('sha256').update(await get(`files/${path}`)).digest('hex') !== sha) problem = 'changed on the way'; }
      catch (e) { problem = e.message; }
      if (!problem) break;
      if (attempt === 3) { bad.push(`${name}: ${problem}`); break; }
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}));
if (bad.length) {
  console.error(`${bad.length} of ${total} screen files would be refused by phones:\n${bad.slice(0, 10).join('\n')}`);
  process.exit(1);
}
console.log(`Android screens ${id.slice(0, 12)}: all ${total} files arrive unchanged.`);
