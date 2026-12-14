#!/usr/bin/env bash
# One-command start: build and start the whole stack, wait for web health, print the URL.
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "$REPO_ROOT"
export TURBO_TELEMETRY_DISABLED=1
HOST_UID="$(id -u)"
HOST_GID="$(id -g)"
export HOST_UID HOST_GID
WEB_PORT="${WEB_PORT:-3000}"
export WEB_PORT
TIMEOUT="${START_TIMEOUT:-180}"

# Compose hands .env.local to the containers (variables exported in your shell do not reach
# them), so sign-in needs these three keys in the file itself.
[ -f "$ENV_LOCAL" ] ||
  die ".env.local not found. Create it with 'install -m 600 .env.example .env.local' and set AUTH_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD_HASH (see README)."
warn_env_local_perms
missing=""
for key in AUTH_SECRET ADMIN_EMAIL ADMIN_PASSWORD_HASH; do
  [ -n "$(env_local_get "$key" || true)" ] || missing="$missing $key"
done
[ -z "$missing" ] ||
  die "set${missing} in .env.local before starting (see .env.example); sign-in cannot work without them."
# shellcheck disable=SC2016 # the $ signs are literal regex anchors and bcrypt separators
if ! env_local_get ADMIN_PASSWORD_HASH | grep -Eq '^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$'; then
  die "ADMIN_PASSWORD_HASH in .env.local is not a bcrypt hash (\$2a\$/\$2b\$/\$2y\$, 60 characters). Generate one with 'pnpm --filter @leadgen/web hash-password' and paste it single-quoted."
fi

# Postgres and Redis passwords: generated into .env.local on the first run (the URLs that
# still hold the Phase 0 defaults are rewritten to use them), then handed to compose.
ensure_generated_secrets
export_compose_secrets

# ./data (or DATA_DIR from .env.local) is mounted at /app/data in the web and worker
# containers, so the host scripts (backups) and the containers see the same files.
HOST_DATA_DIR="$(resolve_data_dir)"
export HOST_DATA_DIR
mkdir -p "$HOST_DATA_DIR/logs" "$HOST_DATA_DIR/screenshots" "$HOST_DATA_DIR/exports" "$HOST_DATA_DIR/backups"

# Containers default to UTC; give them this computer's zone so times and "today" match it.
# Order: TZ exported in the shell, TZ in .env.local, the detected host zone.
[ -n "${TZ:-}" ] || TZ="$(env_local_get TZ || true)"
[ -n "${TZ:-}" ] || TZ="$(detect_host_tz)"
export TZ

echo "Data: $HOST_DATA_DIR  Time zone: $TZ"
# Databases first: a volume created before the passwords were generated still has the old
# Postgres password, so set it before migrate connects with the new one.
docker compose up -d --wait postgres redis
sync_postgres_password
# The `app` profile adds migrate, web and worker to postgres and redis.
docker compose --profile app up -d --build

url="http://127.0.0.1:${WEB_PORT}"
echo "Waiting for ${url}/api/health ..."
for ((i = 0; i < TIMEOUT; i++)); do
  if curl -fsS "${url}/api/health" >/dev/null 2>&1; then
    echo "Ready: ${url}"
    exit 0
  fi
  sleep 1
done

echo "error: web did not become healthy within ${TIMEOUT}s. Check: docker compose --profile app logs web migrate" >&2
exit 1
