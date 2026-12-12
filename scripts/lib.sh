#!/usr/bin/env bash
# Shared helpers for backup.sh / restore.sh. Sourced, not executed.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Read KEY=VALUE lines from <repo>/.env.local for the keys we need, WITHOUT sourcing
# the file (values may contain `$`, e.g. bcrypt hashes) and WITHOUT overriding variables
# that are already set/exported in the environment.
load_env_local() {
  local file="$REPO_ROOT/.env.local" line key value
  [ -f "$file" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      DATABASE_URL=* | DATA_DIR=* | BACKUP_DIR=* | BACKUP_PASSPHRASE=* | BACKUP_RETENTION_DAYS=*) ;;
      *) continue ;;
    esac
    key="${line%%=*}"
    value="${line#*=}"
    case "$value" in
      \'*\') value="${value#\'}"; value="${value%\'}" ;;
      \"*\") value="${value#\"}"; value="${value%\"}" ;;
    esac
    if [ -z "${!key+x}" ]; then
      printf -v "$key" '%s' "$value"
      export "${key?}"
    fi
  done <"$file"
}

# Resolve a possibly-relative path against the repo root (not the caller's cwd).
abs_path() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *) printf '%s\n' "$REPO_ROOT/${1#./}" ;;
  esac
}

die() {
  printf '%s: %s\n' "$(basename "$0")" "$*" >&2
  exit 1
}
