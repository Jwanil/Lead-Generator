#!/usr/bin/env bash
# Start only Postgres and Redis for `pnpm dev` (web + worker run on the host against them).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
export TURBO_TELEMETRY_DISABLED=1

docker compose up -d --wait postgres redis
echo "Postgres on 127.0.0.1:${POSTGRES_PORT:-5432}, Redis on 127.0.0.1:${REDIS_PORT:-6379}. Run: pnpm db:migrate && pnpm dev"
