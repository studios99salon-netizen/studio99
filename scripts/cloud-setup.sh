#!/usr/bin/env bash
# Prepares a cloud agent session, which starts from a fresh clone of the repository.
# Claude Code (claude.ai/code) runs it from the SessionStart hook in .claude/settings.json. Other agents (Devin,
# Codex, Cursor...) run `bash scripts/cloud-setup.sh --force`. Without --force it does nothing outside Claude's cloud,
# so it never touches a developer's own machine.
#
# The cloud environment provides DATABASE_URL as an environment variable (see docs/cloud.md). It must point at a
# the Neon dev branch, never the main branch that holds the live data.
set -euo pipefail

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || [ "${1:-}" = "--force" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/..}"

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund --loglevel=error
fi

# wrangler dev and the seed scripts read .dev.vars (gitignored); tests read DATABASE_URL from the environment.
if [ ! -f .dev.vars ] && [ -n "${DATABASE_URL:-}" ]; then
  printf 'DATABASE_URL="%s"\nDATABASE_SCHEMA="studio99_dev"\nMONGODB_DB="studio99_dev"\n' "$DATABASE_URL" > .dev.vars
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "cloud-setup: DATABASE_URL is not set, so npm test and the local API cannot reach Neon. typecheck and build still work." >&2
fi
