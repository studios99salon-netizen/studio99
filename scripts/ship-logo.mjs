// Puts a new logo live in one step: the web app's icons and a new Android release.
//
//   npm run ship:logo -- ~/Downloads/logo.png                        (note defaults to "Updated Studio99 logo")
//   npm run ship:logo -- ~/Downloads/logo.png --note "New logo"
//   npm run ship:logo -- ~/Downloads/logo.png --dry-run             (everything except deploying, releasing and pushing)
//
// It ships the logo on top of what is already live, not the working folder, so unfinished work here stays local.
// "What is live" is the `live` branch, checked out in ../studio99-release with its own node_modules (kept between
// runs, which is what makes this quick). After deploying the working folder itself with `npm run deploy`, move
// the branch: `git -C ../studio99-release reset --hard <the deployed commit>`.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const LIVE = resolve(ROOT, '../studio99-release');
const ICONS = ['resources/app-icon.png', 'scripts/make-icons.mjs', 'android/app/src/main/res/values/ic_launcher_background.xml', 'android/app/src/main/res/mipmap-*', 'public/pwa-*.png', 'public/maskable-icon-512x512.png', 'public/apple-touch-icon-180x180.png', 'public/favicon.ico'];
const RELEASE = ['android/app/build.gradle', 'app-releases/android.json'];

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const noteAt = args.indexOf('--note');
const note = noteAt >= 0 ? args[noteAt + 1] : 'Updated Studio99 logo';
const image = args.find((a, i) => !a.startsWith('--') && (noteAt < 0 || i !== noteAt + 1));
const fail = (message) => { console.error(`ship-logo: ${message}`); process.exit(1); };
const run = (cmd, cmdArgs, cwd = ROOT) => execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit' });
const out = (cmd, cmdArgs, cwd = ROOT) => execFileSync(cmd, cmdArgs, { cwd, encoding: 'utf8' }).trim();
const git = (cwd, ...a) => out('git', a, cwd);

if (!image || !existsSync(image)) fail('give the path of the new logo, a square PNG');
if (!note) fail('--note needs some text (staff see it in the update prompt)');
if (git(ROOT, 'diff', '--cached', '--name-only')) fail('something is already staged here; commit or unstage it first');
if (git(ROOT, 'status', '--porcelain', '--', ...RELEASE)) fail(`${RELEASE.join(' and ')} have uncommitted changes`);

// 1. The logo and the icons made from it, committed here on their own.
if (resolve(image) !== join(ROOT, 'resources/app-icon.png')) copyFileSync(image, join(ROOT, 'resources/app-icon.png'));
run('node', ['scripts/make-icons.mjs']);
run('git', ['add', '--', ...ICONS]);
const changed = git(ROOT, 'diff', '--cached', '--name-only');
if (!changed && !dry) fail('the icons are the same as before; nothing to ship');
if (changed) run('git', ['commit', '-q', '-m', note]);
const logo = git(ROOT, 'rev-parse', 'HEAD');

// 2. The copy of what is live, with the logo added.
if (!existsSync(LIVE)) fail(`${LIVE} is missing. Create it from the deployed commit: git worktree add -b live ../studio99-release <commit>`);
if (git(LIVE, 'branch', '--show-current') !== 'live' || git(LIVE, 'status', '--porcelain', '--untracked-files=no')) fail(`${LIVE} must be on a clean "live" branch`);
for (const path of ['android/signing', 'android/local.properties']) if (!existsSync(join(LIVE, path))) symlinkSync(join(ROOT, path), join(LIVE, path));
if (changed) run('git', ['cherry-pick', logo], LIVE);
const lock = createHash('sha1').update(readFileSync(join(LIVE, 'package-lock.json'))).digest('hex');
const marker = join(LIVE, 'node_modules/.ship-lock');
if (!existsSync(marker) || readFileSync(marker, 'utf8').trim() !== lock) { run('npm', ['ci'], LIVE); writeFileSync(marker, lock + '\n'); }
if (dry) { console.log(`Dry run: ${LIVE} is ready at ${git(LIVE, 'rev-parse', '--short', 'HEAD')}; nothing was deployed.`); process.exit(0); }

// 3. Web first, then the Android release (which reuses that web build).
run('npm', ['run', 'deploy'], LIVE);
run('node', ['scripts/release-android.mjs', '--skip-web', '--note', note], LIVE);
const version = JSON.parse(readFileSync(join(LIVE, 'app-releases/android.json'), 'utf8'));
run('git', ['add', '--', ...RELEASE], LIVE);
run('git', ['commit', '-q', '-m', `Release Android ${version.version} (build ${version.build})`], LIVE);

// 4. Bring the version bump back here and send both branches to GitHub.
run('git', ['cherry-pick', git(LIVE, 'rev-parse', 'HEAD')]);
copyFileSync(join(LIVE, 'app-releases', version.apk.file), join(ROOT, 'app-releases', version.apk.file));
run('git', ['push', 'origin', git(ROOT, 'branch', '--show-current'), 'live']);
console.log(`The logo is live on the web and in Studio99 ${version.version} (build ${version.build}).`);
