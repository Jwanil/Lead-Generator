#!/usr/bin/env bash
# Stop the stack. Containers are removed; data volumes (Postgres, Redis) and ./data are kept (no -v).
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "$REPO_ROOT"
# docker-compose.yml marks both passwords as required; depending on the Compose version that check
# can also block `down`, so fall back to placeholders when .env.local has none (down uses neither).
export_compose_secrets
: "${POSTGRES_PASSWORD:=not-needed-to-stop}" "${REDIS_PASSWORD:=not-needed-to-stop}"
export POSTGRES_PASSWORD REDIS_PASSWORD
# --profile app so migrate, web and worker are removed too, not just postgres and redis.
docker compose --profile app down
