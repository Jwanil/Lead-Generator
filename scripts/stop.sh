#!/usr/bin/env bash
# Stop the stack. Containers are removed; data volumes (Postgres, Redis) and ./data are kept (no -v).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
docker compose down
