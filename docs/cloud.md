# Working and shipping from the cloud

Everything needed to build, test and ship Studio99 is in this repository. A Claude Code cloud session (claude.ai/code)
or any fresh clone can do the work. Shipping goes through GitHub: nothing has to run on the studio's Mac.

## How a change ships

| Change | How it ships | Where it runs |
| --- | --- | --- |
| Web, dashboard, API, Worker and the Android app's screens | Merge a pull request into `live` | `.github/workflows/deploy.yml` builds, deploys and checks `/api/health?deep` |
| Native Android changes (icon, permissions, `android/`) | Actions → **Release Android** → Run workflow on `live` | `.github/workflows/release-android.yml` signs the APK, uploads it to R2 and commits the version bump to `live` |
| Undo a bad release | Actions → **Roll back** → Run workflow | `.github/workflows/rollback.yml` puts the previous version back; Deploy also does this itself when its health check fails |
| Every push and pull request | Automatic | `.github/workflows/ci.yml` runs typecheck, build and the quick tests; pull requests into `live` also run the Neon Postgres tests, each in schemas of its own. Those are skipped when only screens, styles or docs changed ([needs-db-tests.mjs](../scripts/needs-db-tests.mjs)) |

The Android app packages the full frontend and, from 1.45 (build 46), updates it by itself:

- **Screens.** Every deploy also publishes the app's screens, signed with the app's key, at `/app-screens/`
  (`scripts/build-screens.mjs`). Phones download the files that changed and show them the next time the app opens, or when
  someone returns to it after five minutes. Screens that crash or stay blank on opening are undone on that phone and never
  tried again; a fix goes out with the next deploy. Rolling back the site rolls the screens back too. A mistake that does
  not crash the app is not caught, so check a change before merging it.
- `/app-screens/` is served with `no-transform`. Without it Cloudflare Web Analytics adds its script to the HTML and phones
  refuse the changed files. `scripts/check-screens.mjs` downloads them as a phone does after every deploy.
- **APKs.** The app cannot install apps, itself included, and must stay that way: Google Play Protect blocked a build that could
  as harmful (2026-12-29), and releases are refused if the permission returns. The Update card opens the new APK in the
  browser and Android installs it with a tap. Keep APK releases rare; ship what you can as screens.
- Screens that call something new in `android/` crash or misbehave on older APKs. Release the APK first and raise `minBuild` in
  `app-releases/screens.json` to its build number in the same pull request; older phones then keep their screens until they have it.
- Phones on 1.44 or older need Release Android and a tap on Update once.

Branches:
- `live` is the default branch and what is deployed. Every push to it deploys, and cloud sessions start from it.
- Work happens on feature branches. Agents work on their own branch, open a pull request into `live` and merge it.
- `main` is no longer used.
- Every added or removed feature goes live straight away (the owner's decision, 2026-12-10). Once typecheck, build and
  the tests pass, the agent merges its own pull request into `live` without waiting, then checks that the deploy run
  passed. Never merge a pull request whose checks are failing.

## One-time setup (the owner)

### GitHub repository secrets

Set these under Settings → Secrets and variables → Actions:

| Secret | Used by | What it is |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | deploy, Android release | A Cloudflare API token on the studios99salon account (`6f5e8931…bdfa`). Create it from the **Edit Cloudflare Workers** template and add **Workers R2 Storage: Edit**. |
| `ANDROID_KEYSTORE_BASE64` | Android release | `android/signing/studio99.keystore`, base64-encoded: the original key. It signs every release and the app's screens. |
| `ANDROID_RELEASE_KEY_BASE64` | Android release | `android/signing/studio99-release.p12`, base64-encoded: Studio99's own key, from 1.45. Without both keys installed phones can never update. |
| `ANDROID_RELEASE_KEY_PASSWORD` | Android release | The contents of `android/signing/studio99-release.password`. |
| `DATABASE_URL_TEST` | CI tests | Pooled `postgresql://` connection string for the isolated `dev` branch of the `studio99` Neon project (never the `main` production branch). |
| `TEST_CODE` | deploy | The owner's five-digit test code ([worker/test-code.ts](../worker/test-code.ts)). It must start with 0. Change it here and deploy again to stop the old one. |

From the studio's Mac, after `gh auth login`:

```bash
base64 -i android/signing/studio99.keystore | gh secret set ANDROID_KEYSTORE_BASE64
base64 -i android/signing/studio99-release.p12 | gh secret set ANDROID_RELEASE_KEY_BASE64
gh secret set ANDROID_RELEASE_KEY_PASSWORD < android/signing/studio99-release.password
gh secret set CLOUDFLARE_API_TOKEN          # paste the token when asked
gh secret set DATABASE_URL_TEST             # paste the Neon dev branch pooled connection string
```

Live secrets (`DATABASE_URL` for the `main` Neon branch and the rest) stay as Worker secrets on Cloudflare
(`npx wrangler secret put …`). GitHub never needs them, because a deploy keeps the Worker's existing secrets.

### Neon: an isolated `dev` branch for local dev and tests

In Neon (`wispy-voice-24455139`), `main` holds the live `studio99` schema, while the child `dev` branch holds
`studio99_dev` and `studio99_test`. Use the `dev` branch's pooled connection string for `DATABASE_URL_TEST`, `.dev.vars`
and cloud environments below. Because `dev` has its own compute and storage branch, an agent or test run can never touch
the live `studio99` data on `main`.

### Claude Code cloud environment

At claude.ai/code, create an environment for this repository:

- Network access: **Trusted** (npm, GitHub and Neon), or Custom with `*.neon.tech` added.
- Environment variables: `DATABASE_URL=<the Neon dev branch pooled connection string>`.
- Setup: nothing extra. `.claude/settings.json` runs `scripts/cloud-setup.sh` when a cloud session starts. It installs
  the packages and writes `.dev.vars` pointing at `studio99_dev`.

### Devin

`.devin/blueprint.yaml` holds Devin's setup: Node 22, `npm install`, and notes on how to check and ship. Devin also
reads `AGENTS.md`.

1. At app.devin.ai, go to Settings → Connections and connect GitHub. Give it access to `studios99salon-netizen/studio99`.
2. Settings → Environment → Blueprints: add the repository. Devin finds `.devin/blueprint.yaml` on `live`.
3. In that repository's blueprint editor, open the **Secrets** tab and add `DATABASE_URL` (repository scope) with the
   Neon `dev` branch pooled connection string.
4. Optional: in the repository's **Advanced** tab, turn on "Run on every commit to default branch", so blueprint
   changes apply on their own. Otherwise press **Sync** after changing the file.

Devin runs `bash scripts/cloud-setup.sh --force` at the start of a session to write `.dev.vars`. It ships by
opening a pull request into `live` and merging it.

### Any other agent

Codex, Cursor, Jules and others read `AGENTS.md`. Give the agent Node 22, set the environment variable `DATABASE_URL`
to the Neon `dev` branch pooled connection string, and use `bash scripts/cloud-setup.sh --force` as its setup command.

### Never give a cloud agent production keys

Do not give any cloud environment `CLOUDFLARE_API_TOKEN` or the live connection string. Cloud sessions ship by
opening pull requests and merging them. GitHub Actions holds the production keys.

## What a cloud session can and cannot do

Can:
- `npm run typecheck`, `npm run build`, `npm test` (with `DATABASE_URL`), `npx vitest run test/<file>.test.ts`.
- `npm run preview` serves the built site and the local Worker on port 5173. `/preview/` shows the employee screens without signing in.
- `npm run seed:dev` and `npm run sandbox` against the dev and sandbox databases.
- Push a branch, open a pull request into `live` and merge it once its checks pass. Merging it deploys.

Cannot, by design:
- Deploy directly, touch the live database or read live backups. Use the workflows, or ask the owner.
- `npm run ship:logo`, which drives the `../studio99-release` folder on the Mac. From the cloud, put the new
  image at `resources/app-icon.png`, run `node scripts/make-icons.mjs`, commit the icons, merge into `live`, then run **Release Android**.

## Rules every agent keeps

These are the owner's standing decisions:

- Ship at once: merge each feature's pull request into `live` as soon as its checks pass. Don't leave it open for
  the owner.
- One address and one sign-in: `dashboard.salon99.studio` with `/login/`. Do not add a second address or a second
  sign-in. The one exception is `iphone.salon99.studio` (2026-12-25), the same site as the iPhone Home Screen app.
  Do not redirect `/` on the dashboard host, because the Android app loads `/`. `app.salon99.studio` stays until
  every phone runs 1.25 or later (Team management → App control).
- Android updates reach phones only through the in-app updater (Release Android). Never plan on a cable or adb, and
  never send APK files. Never change the signing keys. The owner approved one move, on 2026-12-29: from Android's debug
  certificate to Studio99's own key, from 1.45. Both keys sign every release (`scripts/sign-android.mjs`).
- `FACE_CHECK_MODE` stays `"basic"`. Do not switch it to `"verified"` or deploy the face verifier unless the owner asks.
- Cloudflare: only the studios99salon account (`account_id` in `wrangler.jsonc`).
- The account is moving to Workers Paid. Add `"limits": { "cpu_ms": 5000 }` to `wrangler.jsonc` only after the owner
  confirms the upgrade, because free accounts reject that setting.
- Data changes must be additive (records are JSON, with no migrations), so the previous Worker keeps working during a deploy.
- Follow the [design principles](../README.md#design-principles) and the quiet-design skill for any UI.
