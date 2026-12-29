<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

Follow the [Design principles](README.md#design-principles) when adding or changing app UI. The [quiet-design skill](.claude/skills/quiet-design/SKILL.md) explains how to apply them (adapted from reason.bot's principles): tokens, building blocks, recipes and pitfalls.

To put a new logo live (web icons plus an Android release) without shipping unfinished work, run `npm run ship:logo -- <image.png>`; see [scripts/ship-logo.mjs](scripts/ship-logo.mjs). The `live` branch in `../studio99-release` is what is deployed.

## Working from the cloud

Cloud sessions and fresh clones have everything they need. [docs/cloud.md](docs/cloud.md) explains how a change ships through GitHub Actions and lists the secrets and the owner's standing decisions that every agent keeps. In short: work on your own branch, open a pull request into `live` and merge it as soon as typecheck, build and the tests pass. Every added or removed feature goes live straight away; don't leave the pull request for the owner. Merging deploys (`.github/workflows/deploy.yml`); check that the deploy run passed. Native Android changes ship with the **Release Android** workflow. Never deploy directly from a session, and never touch the live `studio99` database.

## Checking a change

- `npm run typecheck` and `npm run build` take seconds; run both after any change.
- `npm test` talks to the `studio99_test` schema on the isolated Neon `dev` branch over HTTPS/WebSockets. Run one file while iterating (`npx vitest run test/messages.test.ts`) and the full suite before shipping.
- On GitHub, a pull request that changes only screens, styles, public files or docs skips the database tests ([scripts/needs-db-tests.mjs](scripts/needs-db-tests.mjs) decides). Merge it as soon as the quick checks pass. Pull requests do not wait for each other.
- `npm run preview` serves the built `out/` folder with the local Worker on port 5173; `/preview/` shows the employee screens without signing in.
- Import `m` with `import * as m from 'motion/react-m'`, never `m` or `motion` from `motion/react`: that entry point pulls the whole animation feature set into startup JavaScript. Reveals in `src/motion` use the browser's Web Animations; do not add an animation library for them.
