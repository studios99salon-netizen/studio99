# Studio99 operations runbook

What to check when something looks wrong, and how to recover data. Commands run from the project folder.

## Remote control

Everything here works from anywhere with a browser. Nothing needs the studio's Mac or anyone's phone in hand.

| You want to | Do this | Takes effect |
| --- | --- | --- |
| Ship a change or a fix | Merge into `live` | About 2 minutes; open phones reload within 5 minutes |
| Undo a bad release | GitHub → Actions → **Roll back** → Run workflow | About 1 minute |
| Close the app for everyone but admins | App control → Under maintenance or Access off | Within a minute |
| Lift the “in progress” curtain over the whole site (browsers only; the Android app and the iPhone Home Screen app keep working, and `/login/` in an iPhone’s browser shows how to install) | `UNDER_MAINTENANCE` in `src/components/AppGate.tsx` shows or lifts it; its words are in `src/screens/Curtain.tsx`. It has no end date and does not lift itself | After a deploy |
| Let the developer past that curtain without lifting it for everyone | “Are you a developer?” on the curtain asks for the PIN. Set or change it with `npx wrangler secret put DEVELOPER_PIN --name studio99-attendance` (4 to 12 digits). It opens that browser for 12 hours and signs nobody in | At once |
| Tell everyone something | App control → Banner | Within a minute |
| Sign everyone out | App control → **Sign out everyone** | Their next request |
| An employee lost their phone or shared their code | Codes → the person → **Replace code** | Their next request |
| Someone left the salon | Login codes or People → the person → **Remove access**. Signs them out everywhere and deletes their code; attendance and pay stay. **Restore access** in People gives them a new code | Their next request |
| Sign one person out, reset an admin's password, or change their access | People → the person | Their next request |
| Push a new Android app, or force it | Actions → **Release Android** (tick *required* to block older versions) | Next time the app opens |

How a broken release is contained:

- **Deploy** checks the live site after every deploy (`scripts/check-live.mjs`): the health check, the main pages and the
  build id. If the site worked before and fails now, it puts the previous version back and the run fails, which GitHub
  emails about.
- If a release crashes on start, a small script outside the app (`src/recovery-script.ts`) keeps looking for a newer
  version and loads it, so phones that keep the app open recover on their own once a fix or rollback is live.
- If the app stays on its grey loading screen, a script file failed to load. Phones cache files under `/_next/static/` for
  a year, including a "not found" answer received in the middle of a deploy. The same script fetches the file again and
  reloads. On a phone it can't reach, clear the app's cache (App info → Storage usage → Clear cache, not Clear data).
- A rollback changes code, not data. For data, see Backups and restore.

Control rests on these accounts. Whoever holds them holds the app, so keep two-step verification and recovery codes on
each: GitHub (`studios99salon-netizen`), Cloudflare and Gmail (studios99salon), the domain registrar for
`salon99.studio`, and the database provider. Phones load `dashboard.salon99.studio`, so the domain must never lapse.

If every admin is locked out of the app, reset the owner's password with `npm run create-admin -- --username owner --remote`,
which needs the live database connection string. A second admin account avoids needing it.

## Is it up?

| Check | How |
| --- | --- |
| Quick | `curl https://studio99-attendance.studio99-attendance.workers.dev/api/health` → `{"ok":true}` |
| Deep (database + photo storage, with timings) | add `?deep` → HTTP 503 if either is down |
| In the app | Settings → Activity log → **System status** (admins) |

## Reading logs

Workers Logs is enabled (`observability` in `wrangler.jsonc`). Every write, every failure, every 429 and every request slower than 1.5 s is logged as JSON:

```json
{"level":"error","event":"request","requestId":"9f2c…","method":"POST","route":"/api/attendance/check-in","status":500,"ms":812,"userId":7}
```

- Error messages shown to people end with **(ref 9f2c1a7b)**. Search the logs for that request id to find the exact failure and its stack trace (`event: "unhandled"`).
- Every request the server turns down (except sign-in expiry and not-found) is logged as `event: "rejected"` with the reason the person saw, such as `"reason": "You are 420 m from Studio99…"`. When someone says clock-in failed, filter Workers Logs for `rejected` and their `userId` to see why. Request bodies are never logged.
- When a face check never finishes, filter for `event: "face_trace"` and the `userId`. Every phone, iPhone and Android, reports the `step` it reached, its `tries` and the `reason` shown. For a missed blink, `eyesHighest` must rise at least 0.22 above `eyesOpen` and pass 0.38 ([src/blink.ts](../src/blink.ts)); a low `fps` means the phone was too slow to see a quick one. No photo, face data or location is logged.
- Live tail: `npx wrangler tail studio99-attendance --format pretty`
- Dashboard: Cloudflare → Workers & Pages → studio99-attendance → Logs.

## Nightly maintenance (02:00 IST)

A cron trigger deletes expired sessions, old failed sign-ins and expired retry keys, then backs up the whole database to R2 (see Backups below). It logs `event: "maintenance"` with the number of **missed check-outs** (shifts left open past the limit in the attendance rules) and the backup's `backupKey` and `backupBytes`.

- `warn` means someone needs a correction: Manage team → Today → **Correct**, with a reason.
- `error`, or an `event: "maintenance.backup_failed"` line, means last night's backup or cleanup did not finish. Take a manual backup (`npm run db:backup`) and look at the message.

## Protection limits

| Limit | Value | Where |
| --- | --- | --- |
| Any API call | 240 / minute per signed-in session (per IP when signed out) | `RL_API` in `wrangler.jsonc` |
| Sign-in | 10 / minute per IP, plus lockout after 8 wrong passwords in 15 minutes | `RL_SENSITIVE`, `worker/auth.ts` |
| Employee codes | 5 wrong codes in 15 minutes or 20 a day per network, 100 a day for the whole salon | `worker/codes.ts` |
| Check-in / clock-out | 10 / minute per person | `RL_SENSITIVE` |
| Request body | 32 KB JSON, 3 MB selfie upload | `worker/protect.ts` |

People who hit a limit see “Too many requests… wait a minute”. Raise a limit by editing `wrangler.jsonc` and deploying.

### CPU time and the Workers plan

Reads and single writes go to Neon as one HTTPS request each, with no database connection to set up. A write that is recorded in history opens a short connection for its transaction. On Atlas every request opened a connection, at 70–170 ms of CPU; measure again after the move. The Workers **free** plan allows 10 ms per request, so the account should still be on **Workers Paid**. Once it is, `limits.cpu_ms` in `wrangler.jsonc` caps a runaway request (free accounts reject that setting).

To see CPU per route, filter Workers Logs (Observability) for the Worker and sort by CPU time, or look for `outcome` other than `ok`.

## Backups and restore

The database is Neon Postgres (project `wispy-voice-24455139`, AWS Singapore). The live data is the `studio99` schema on the `main` branch. The separate `dev` branch holds `studio99_dev` (local development), `studio99_sandbox`, and the `studio99_…_test` schemas that tests empty. The Worker runs next to it (`placement` in `wrangler.jsonc`), and `worker/mongo.ts` turns the app's queries into SQL. The connection string is the `DATABASE_URL` secret, set in production with `npx wrangler secret put DATABASE_URL`; the gitignored `.dev.vars` holds the `dev` branch's.

### 1. Neon history

Neon can put a branch back to an earlier moment (Neon console → Backup & Restore). How far back depends on the plan, so check it there and keep the file backups below as well.

### 2. Nightly backups in R2

Every night at 02:00 IST the Worker writes the whole database to the private R2 bucket `studio99-selfies` as `db-backups/studio99-<YYYY-MM-DD>.json`, in the same format as `npm run db:backup`. It keeps 30 days and deletes older copies (`worker/backup.ts`). No route serves this prefix.

To check one, or restore from it:

```sh
npx wrangler r2 object get studio99-selfies/db-backups/studio99-2026-12-06.json --remote --file backups/studio99-r2-2026-12-06.json
npm run db:restore-check -- backups/studio99-r2-2026-12-06.json
```

The files are also listed in the Cloudflare dashboard → R2 → `studio99-selfies` → `db-backups/`.

### 3. File backups on this Mac

```sh
npm run db:backup                                   # live → backups/studio99-<time>.json
npm run db:restore-check -- backups/<file>.json     # loads it into a throwaway schema, checks it, drops it
```

Backups hold personal data (names, emails, locations). Keep them private; `backups/` is git-ignored. Run one before every deploy that changes how data is stored, and weekly.

To restore, load the file into a new schema, check it, then point the Worker at it:

```sh
npm run db:restore-check -- backups/<file>.json --into studio99_restored
# add DATABASE_URL=<main branch> in front to restore on the live branch
# then set "DATABASE_SCHEMA": "studio99_restored" in wrangler.jsonc and merge it into live
```

Selfies live in the R2 bucket `studio99-selfies` and are not part of these backups. Records keep working if a photo is missing; the photo just shows as unavailable.

### 4. Mistaken single change

Most changes can be undone in the app from the **Activity log**, which shows the before and after values and who made the change. Attendance times are fixed with **Correct** (a reason is required and kept).

## Moving live from Atlas to Neon

Until this is done, live runs on Atlas. The previous Worker keeps reading Atlas, so rolling back returns to it, but anything saved on Neon in the meantime is not there. Keep the app closed until the checks pass.

1. Pick a quiet time. Team management → App control → **Under maintenance**, so nobody clocks in during the copy. Admins must not change anything either.
2. Copy and compare every record. Atlas is only read, and a backup file is written first:
   `MONGODB_URI=<live> npm run db:copy-from-mongo -- --remote --target-url <Neon main branch URL>`
   Then build the client demo's data there: `DATABASE_URL=<Neon main branch URL> npm run seed:demo`.
3. `npx wrangler secret put DATABASE_URL` with the `main` branch's pooled URL. The live Worker ignores it.
4. Merge the pull request. Deploy checks the database and puts the previous version back if it doesn't answer.
5. Sign in, open attendance, invoices and history, then set App control back to **Open**. The closed state was copied too.

To go back: run the **Roll back** workflow. Keep the Atlas cluster until Neon has run for a few weeks.

## Deploying

Merging into `live` on GitHub deploys automatically (`.github/workflows/deploy.yml`), and so does **Run workflow** on the Deploy action. See [cloud.md](cloud.md). To deploy from a machine instead:

```sh
npm run test:parallel && npm run test:performance   # database tests in groups, then the rest
npm run db:backup
npm run deploy
curl "https://dashboard.salon99.studio/api/health?deep"
```

### Android app updates

Web changes reach phones on 1.45 or later by themselves after a deploy (see [cloud.md](cloud.md)); a deploy from this Mac needs the signing key below to publish them. Native changes (icon, launch screen, permissions, plugins) need a new APK. Publish it from GitHub (Actions → **Release Android** on `live`, see [cloud.md](cloud.md)) or from this Mac:

```sh
npm run release:android -- --note "What changed"            # phones show an Update card on next open
npm run release:android -- --required --note "..."          # older versions are blocked until they update
```

The APK and `android.json` go to R2 (`studio99-selfies/app-releases/`) and are served at `/api/app/android`; no deploy is needed. Every release is signed with both keys in `android/signing/` (git-ignored; `scripts/sign-android.mjs`): keep a backup of the whole folder, password file included, because without it installed phones can never update again. `--build-only` makes the APK without publishing it.

Records are stored as JSON, so new fields are added by the code that writes them. Missing tables and indexes are created on the Worker's first query. Keep changes additive so the previous Worker version keeps working until the new one is live. Roll back with the **Roll back** workflow (see Remote control) or `npx wrangler rollback`.
