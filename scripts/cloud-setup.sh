#!/usr/bin/env bash
# Prepares a cloud agent session, which starts from a fresh clone of the repository.
# Claude Code (claude.ai/code) runs it from the SessionStart hook in .claude/settings.json. Other agents (Devin,
# Codex, Cursor...) run `bash scripts/cloud-setup.sh --force`. Without --force it does nothing outside Claude's cloud,
# so it never touches a developer's own machine.
#
# The cloud environment provides MONGODB_URI as an environment variable (see docs/cloud.md). It must point at a
# database user that can reach only studio99_dev and studio99_test, never the live studio99 database.
set -euo pipefail

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || [ "${1:-}" = "--force" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/..}"

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund --loglevel=error
fi

# wrangler dev and the seed scripts read .dev.vars (gitignored); tests read MONGODB_URI from the environment.
if [ ! -f .dev.vars ] && [ -n "${MONGODB_URI:-}" ]; then
  printf 'MONGODB_URI="%s"\nMONGODB_DB="studio99_dev"\n' "$MONGODB_URI" > .dev.vars
fi

if [ -z "${MONGODB_URI:-}" ]; then
  echo "cloud-setup: MONGODB_URI is not set, so npm test and the local API cannot reach Atlas. typecheck and build still work." >&2
fi
