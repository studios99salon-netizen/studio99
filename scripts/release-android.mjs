// Builds a new version of the Android app and publishes it, so every installed phone offers the update.
//
//   node scripts/release-android.mjs --note "New app icon"                 (optional update)
//   node scripts/release-android.mjs --required --note "Works with ..."    (older versions must update first)
//   node scripts/release-android.mjs --verify                               (check the live site serves the last release)
//
// Run for Android UI or native changes. It bumps android/app/build.gradle, builds a signed release APK, checks
// it is signed with the same key as earlier releases, and uploads it with app-releases/android.json to R2. Phones see
// it the next time the app opens or comes back to the foreground. No deploy is needed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const GRADLE = join(ROOT, 'android/app/build.gradle');
const OUT = join(ROOT, 'app-releases');
const MANIFEST = join(OUT, 'android.json');
const BUCKET = 'studio99-selfies/app-releases';
const SITE = 'https://dashboard.salon99.studio';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const values = (name) => args.flatMap((a, i) => (a === name && args[i + 1] !== undefined ? [args[i + 1]] : []));
const fail = (message) => { console.error(`release-android: ${message}`); process.exit(1); };

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), 'Library/Android/sdk');
const javaHome = process.env.JAVA_HOME || ['/opt/homebrew/opt/openjdk@21', '/Applications/Android Studio.app/Contents/jbr/Contents/Home'].find(existsSync);
const env = javaHome ? { ...process.env, JAVA_HOME: javaHome, PATH: `${javaHome}/bin:${process.env.PATH}` } : process.env;
const run = (cmd, cmdArgs, cwd = ROOT) => execFileSync(cmd, cmdArgs, { cwd, env, stdio: 'inherit' });

async function verify(expected) {
  const live = await fetch(`${SITE}/api/app/android`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!live?.apk) fail(`${SITE}/api/app/android has no release yet.`);
  if (live.build !== expected.build) fail(`the live release is build ${live.build}; app-releases/ has build ${expected.build}`);
  const apk = await fetch(`${SITE}/api/app/android/${live.apk.file}`);
  if (!apk.ok) fail(`${live.apk.file} is not downloadable (HTTP ${apk.status})`);
  const sha = createHash('sha256').update(Buffer.from(await apk.arrayBuffer())).digest('hex');
  if (sha !== expected.apk.sha256) fail(`${live.apk.file} on the live site does not match the release`);
  console.log(`Studio99 ${live.version} (build ${live.build}) is live: phones will offer it the next time the app opens.`);
}

const previous = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : null;
if (flag('--verify')) {
  if (!previous) fail('there is no release in app-releases/ to verify');
  await verify(previous);
  process.exit(0);
}

const notes = values('--note').map((n) => n.trim()).filter(Boolean);
if (!notes.length) fail('describe the release with at least one --note "…" (staff see it in the update prompt)');

// Version: the build number always goes up; the version name bumps its last part unless --version is given.
const gradle = readFileSync(GRADLE, 'utf8');
const code = Number(gradle.match(/versionCode (\d+)/)?.[1]);
const name = gradle.match(/versionName "([\d.]+)"/)?.[1];
if (!code || !name) fail('android/app/build.gradle needs versionCode and versionName');
const build = Math.max(code, previous?.build ?? 0) + 1;
const version = values('--version').at(-1) ?? name.replace(/(\d+)$/, (n) => String(Number(n) + 1));
if (!/^\d+(\.\d+)+$/.test(version)) fail('--version must look like 1.16');
writeFileSync(GRADLE, gradle.replace(/versionCode \d+/, `versionCode ${build}`).replace(/versionName "[\d.]+"/, `versionName "${version}"`));
console.log(`Releasing Studio99 ${version} (build ${build})`);

const apkPath = join(ROOT, 'android/app/build/outputs/apk/release/app-release.apk');
try {
  run('node', ['scripts/build-android.mjs']);
  run('./gradlew', ['-q', 'assembleRelease'], join(ROOT, 'android'));
  if (!existsSync(apkPath)) throw new Error('no APK');
  const files = new Set(execFileSync('jar', ['tf', apkPath], { env, encoding: 'utf8' }).split(/\r?\n/));
  const root = join(ROOT, 'out');
  for (const file of readdirSync(root, { recursive: true })) {
    if (statSync(join(root, file)).isFile() && !files.has('assets/public/' + file)) {
      console.error('Missing APK content:', file);
      throw new Error('Incomplete Android app');
    }
  }
} catch {
  writeFileSync(GRADLE, gradle);
  fail('the build failed; the version was put back');
}

// Phones only accept an update signed with the key of the installed app.
const buildTools = readdirSync(join(sdk, 'build-tools')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
const certs = execFileSync(join(sdk, 'build-tools', buildTools, 'apksigner'), ['verify', '--print-certs', apkPath], { encoding: 'utf8', env });
const signer = certs.match(/certificate SHA-256 digest:\s*([0-9a-f]+)/i)?.[1];
if (!signer) { writeFileSync(GRADLE, gradle); fail('could not read the APK signature'); }
if (previous?.signer && previous.signer !== signer) {
  writeFileSync(GRADLE, gradle);
  fail('this build is signed with a different key than the last release, so phones would refuse it. Restore android/signing/studio99.keystore.');
}

mkdirSync(OUT, { recursive: true });
const file = `studio99-${version}-${build}.apk`;
copyFileSync(apkPath, join(OUT, file));
for (const old of readdirSync(OUT).filter((f) => f.endsWith('.apk') && f !== file)) rmSync(join(OUT, old));
const bytes = readFileSync(join(OUT, file));
const published = new Date().toISOString();
const manifest = {
  version, build, published, notes,
  minBuild: flag('--required') ? build : (previous?.minBuild ?? 0),
  signer,
  apk: { file, sha256: createHash('sha256').update(bytes).digest('hex'), size: statSync(join(OUT, file)).size },
  releases: [...(previous?.releases ?? []), { version, build, published, notes }].slice(-25),
};
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');

// Upload the APK first and the manifest last, so phones never see a release whose file is missing.
run('npx', ['wrangler', 'r2', 'object', 'put', `${BUCKET}/${file}`, '--file', join(OUT, file), '--content-type', 'application/vnd.android.package-archive', '--remote']);
run('npx', ['wrangler', 'r2', 'object', 'put', `${BUCKET}/android.json`, '--file', MANIFEST, '--content-type', 'application/json', '--remote']);
await verify(manifest);
console.log(`APK: app-releases/${file} (${(manifest.apk.size / 1048576).toFixed(1)} MB)`);
