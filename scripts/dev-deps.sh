#!/usr/bin/env bash
# Start only Postgres and Redis for `pnpm dev` (web + worker run on the host against them).
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "$REPO_ROOT"
export TURBO_TELEMETRY_DISABLED=1

# Generate the Postgres and Redis passwords into .env.local (created, mode 600, if missing)
# and point the Phase 0 default URLs at them; `pnpm dev` and `pnpm db:migrate` read the URLs.
warn_env_local_perms
ensure_generated_secrets
export_compose_secrets

docker compose up -d --wait postgres redis
# A volume created before the passwords were generated keeps its old password until this runs.
sync_postgres_password
echo "Postgres on 127.0.0.1:${POSTGRES_PORT:-5432}, Redis on 127.0.0.1:${REDIS_PORT:-6379} (passwords in .env.local). Run: pnpm db:migrate && pnpm dev"
