# Studio99 operations runbook

What to check when something looks wrong, and how to recover data. Commands run from the project folder.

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
- Live tail: `npx wrangler tail studio99-attendance --format pretty`
- Dashboard: Cloudflare → Workers & Pages → studio99-attendance → Logs.

## Nightly maintenance (02:00 IST)

A cron trigger deletes expired sessions, old failed sign-ins and expired retry keys, and logs `event: "maintenance"` with the number of **missed check-outs** (shifts left open past the limit in the attendance rules). A `warn` level means someone needs a correction: Manage team → Today → **Correct**, with a reason.

## Protection limits

| Limit | Value | Where |
| --- | --- | --- |
| Any API call | 240 / minute per signed-in session (per IP when signed out) | `RL_API` in `wrangler.jsonc` |
| Sign-in | 10 / minute per IP, plus lockout after 8 wrong passwords in 15 minutes | `RL_SENSITIVE`, `worker/auth.ts` |
| Check-in / clock-out | 10 / minute per person | `RL_SENSITIVE` |
| Request body | 32 KB JSON, 3 MB selfie upload | `worker/protect.ts` |

People who hit a limit see “Too many requests… wait a minute”. Raise a limit by editing `wrangler.jsonc` and deploying.

## Backups and restore

### 1. Point-in-time restore (first choice)

D1 Time Travel keeps the live database's history (7 days on the free plan, 30 days on paid). Nothing to set up.

```sh
npx wrangler d1 time-travel info attendance --timestamp 2026-11-06T09:00:00+05:30   # see the bookmark for a moment
npx wrangler d1 time-travel restore attendance --timestamp 2026-11-06T09:00:00+05:30
```

Restore **replaces the whole database** with that moment; anything recorded after it is lost. Take a backup first (step 2) so the newer rows can be recovered by hand if needed.

### 2. File backups

```sh
npm run db:backup                                   # live → backups/attendance-live-<time>.sql
npm run db:restore-check -- backups/<file>.sql      # proves it restores (throwaway database)
```

Backups hold personal data (names, emails, locations). Keep them private; `backups/` is git-ignored. Run one before every deploy that includes a migration, and weekly.

A raw D1 export can't be re-imported as-is (rows arrive before the tables they reference). To restore a file into a database, let the check write a reordered copy, then import that:

```sh
npm run db:restore-check -- backups/<file>.sql --write restorable.sql
npx wrangler d1 execute <empty-database> --remote --file restorable.sql
```

Selfies live in the R2 bucket `studio99-selfies` and are not part of these backups. Records keep working if a photo is missing; the photo just shows as unavailable.

### 3. Mistaken single change

Most changes can be undone in the app from the **Activity log**, which shows the before and after values and who made the change. Attendance times are fixed with **Correct** (a reason is required and kept).

## Deploying

```sh
npm test                                       # API, engine and performance tests
npm run db:backup                              # if the release has a migration
npx wrangler d1 migrations apply attendance --remote
npm run deploy
curl "https://studio99-attendance.studio99-attendance.workers.dev/api/health?deep"
```

Migrations are additive (new tables and columns), so the previous Worker version keeps working until the new one is live. Roll back the Worker with `npx wrangler rollback` if needed.
