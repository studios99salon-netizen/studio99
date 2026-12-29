// Builds the site for a deploy, with the Android app's screens beside it in out/app-screens/. Installed apps (1.44 and
// later) download the files that changed and show them the next time they open, without a new APK (Screens.java).
//
//   node scripts/build-screens.mjs          (run by `npm run deploy`)
//
// The list of files is signed with the app's signing key, and phones refuse one that is not. Without the key the site
// is built as usual and phones keep the screens they have.
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, sign, X509Certificate } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'out');
const KEYSTORE = join(ROOT, 'android/signing/studio99.keystore');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** Every file of the app's export and its hash. The id depends on nothing else, so equal screens have equal ids. */
export function listScreens(dir) {
  const files = {};
  for (const name of readdirSync(dir, { recursive: true }).map((n) => n.split(sep).join('/')).sort()) {
    if (name === '_headers' || name === 'screens.json' || name.startsWith('app-screens/')) continue;
    if (statSync(join(dir, name)).isFile()) files[name] = sha256(readFileSync(join(dir, name)));
  }
  return { id: sha256(JSON.stringify(files)), files };
}

/** The APK's own list, so the app knows which files it already has. */
export function writePackedList(dir = OUT) {
  writeFileSync(join(dir, 'screens.json'), JSON.stringify(listScreens(dir)));
}

/** Writes the signed list and the files it names, each called after its hash. */
export function publishScreens(from, to, { minBuild, key }) {
  const { id, files } = listScreens(from);
  const list = JSON.stringify({ id, minBuild, files });
  rmSync(to, { recursive: true, force: true });
  mkdirSync(join(to, 'files'), { recursive: true });
  for (const [name, sha] of Object.entries(files)) copyFileSync(join(from, name), join(to, 'files', sha + extname(name)));
  writeFileSync(join(to, 'manifest.json'), JSON.stringify({ list, signature: sign('sha256', Buffer.from(list), key).toString('base64') }));
  return { id, count: Object.keys(files).length };
}

/** The app's signing key, checked against the certificate of the last release. */
function signingKey() {
  const read = (...args) => {
    const command = ['pkcs12', '-in', KEYSTORE, '-passin', 'pass:android', '-nodes', ...args];
    try { return execFileSync('openssl', command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { return execFileSync('openssl', [...command, '-legacy'], { encoding: 'utf8' }); }
  };
  const key = createPrivateKey(read('-nocerts'));
  const certificate = new X509Certificate(read('-nokeys'));
  const { signer } = JSON.parse(readFileSync(join(ROOT, 'app-releases/android.json'), 'utf8'));
  const matches = createPublicKey(key).equals(certificate.publicKey) && sha256(certificate.raw) === signer;
  if (!matches) throw new Error('android/signing/studio99.keystore is not the key the installed app is signed with.');
  return key;
}

function main() {
  const build = (env = {}) => execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  if (!existsSync(KEYSTORE)) {
    console.warn(`${process.env.GITHUB_ACTIONS ? '::warning::' : ''}No signing key, so the Android app's screens are not published.`);
    build();
    return;
  }
  const key = signingKey();
  const { minBuild } = JSON.parse(readFileSync(join(ROOT, 'app-releases/screens.json'), 'utf8'));
  build({ NEXT_PUBLIC_BUNDLED: '1' });
  // The site's own build replaces out/, so the app's screens wait elsewhere.
  const waiting = join(ROOT, 'node_modules/.cache/studio99-screens');
  rmSync(waiting, { recursive: true, force: true });
  cpSync(OUT, waiting, { recursive: true });
  build();
  const { id, count } = publishScreens(waiting, join(OUT, 'app-screens'), { minBuild, key });
  rmSync(waiting, { recursive: true, force: true });
  console.log(`Android screens ${id.slice(0, 12)}: ${count} files, for build ${minBuild} and later.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
