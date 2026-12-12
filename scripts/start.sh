#!/usr/bin/env bash
# One-command start: build and start the whole stack, wait for web health, print the URL.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
export TURBO_TELEMETRY_DISABLED=1
HOST_UID="$(id -u)"
HOST_GID="$(id -g)"
export HOST_UID HOST_GID
WEB_PORT="${WEB_PORT:-3000}"
export WEB_PORT
TIMEOUT="${START_TIMEOUT:-180}"

mkdir -p data/logs data/screenshots data/exports data/backups

if [ ! -f .env.local ]; then
  echo "warning: .env.local not found; sign-in will not work until AUTH_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD_HASH are set (see .env.example)." >&2
fi

docker compose up -d --build

url="http://127.0.0.1:${WEB_PORT}"
echo "Waiting for ${url}/api/health ..."
for ((i = 0; i < TIMEOUT; i++)); do
  if curl -fsS "${url}/api/health" >/dev/null 2>&1; then
    echo "Ready: ${url}"
    exit 0
  fi
  sleep 1
done

echo "error: web did not become healthy within ${TIMEOUT}s. Check: docker compose logs web migrate" >&2
exit 1
