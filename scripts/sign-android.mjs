// Signs a built APK with Studio99's own key, and keeps it installable over every earlier version.
//
//   node scripts/sign-android.mjs <file.apk>
//
// Up to 1.44 the app was signed with Android's debug certificate. app-releases/signing-lineage is the old key's signed
// statement that the new one takes over. Android 13 and later go by the new key; older versions keep checking the old
// one (Android's advice for changing keys). So both keys are needed for every release, for good.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OLD_KEY = join(ROOT, 'android/signing/studio99.keystore');
const KEY = join(ROOT, 'android/signing/studio99-release.p12');
const PASSWORD = join(ROOT, 'android/signing/studio99-release.password');
const LINEAGE = join(ROOT, 'app-releases/signing-lineage');

/** SHA-256 of the certificates phones check. Changing either one cuts installed phones off from updates. */
export const OLD_SIGNER = '7c47d69a1ad711322feef797e4b0cbd630946fd8b0c4b60b745b965a26012969';
export const SIGNER = '800e31031fd39d7930999dbed085b33fef58564aca73c0aa01a1ebd119777e22';

/** What stops a release from being signed, or null. Checked before the build, which takes minutes. */
export function missingKey() {
  const missing = [OLD_KEY, KEY, PASSWORD, LINEAGE].filter((file) => !existsSync(file));
  return missing.length ? `cannot sign without ${missing.map((file) => file.slice(ROOT.length)).join(' and ')} (see docs/cloud.md)` : null;
}

/** Google Play Protect blocks a sideloaded app that may install or remove apps, whatever it does with it (1.45, 2026-12-29). */
const BLOCKED = ['REQUEST_INSTALL_PACKAGES', 'UPDATE_PACKAGES_WITHOUT_USER_ACTION', 'REQUEST_DELETE_PACKAGES'];

function buildTool(name, args) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), 'Library/Android/sdk');
  const newest = readdirSync(join(sdk, 'build-tools')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
  const java = process.env.JAVA_HOME || ['/opt/homebrew/opt/openjdk@21', '/Applications/Android Studio.app/Contents/jbr/Contents/Home'].find(existsSync);
  const env = java ? { ...process.env, JAVA_HOME: java, PATH: `${java}/bin:${process.env.PATH}` } : process.env;
  return execFileSync(join(sdk, 'build-tools', newest, name), args, { encoding: 'utf8', env });
}

const apksigner = (args) => buildTool('apksigner', args);

/** The certificate each Android version checks. */
export function signers(apk) {
  const at = (version) => apksigner(['verify', '--print-certs', '--min-sdk-version', version, '--max-sdk-version', version, apk])
    .match(/certificate SHA-256 digest:\s*([0-9a-f]+)/i)?.[1];
  return { older: at('30'), current: at('36') };
}

export function signApk(apk) {
  const problem = missingKey();
  if (problem) throw new Error(problem);
  const permissions = buildTool('aapt2', ['dump', 'permissions', apk]);
  const blocked = BLOCKED.filter((name) => permissions.includes(`'android.permission.${name}'`));
  if (blocked.length) throw new Error(`the APK asks for ${blocked.join(' and ')}, so Google Play Protect would block it as harmful`);
  apksigner(['sign', '--ks', OLD_KEY, '--ks-pass', 'pass:android',
    '--next-signer', '--ks', KEY, '--ks-pass', `file:${PASSWORD}`, '--lineage', LINEAGE, apk]);
  const found = signers(apk);
  if (found.older !== OLD_SIGNER || found.current !== SIGNER) throw new Error('the APK is not signed with Studio99’s keys, so phones would refuse it');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  signApk(process.argv[2]);
  console.log('Signed with the Studio99 key.');
}
