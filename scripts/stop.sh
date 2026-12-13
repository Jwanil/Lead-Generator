#!/usr/bin/env bash
# Stop the stack. Containers are removed; data volumes (Postgres, Redis) and ./data are kept (no -v).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# --profile app so migrate, web and worker are removed too, not just postgres and redis.
docker compose --profile app down
