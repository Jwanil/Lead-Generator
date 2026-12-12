#!/usr/bin/env bash
# Shared helpers for start.sh, backup.sh and restore.sh. Sourced, not executed.
# Keep it bash 3.2 compatible (macOS /bin/bash).

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_LOCAL="$REPO_ROOT/.env.local"

die() {
  printf '%s: %s\n' "$(basename "$0")" "$*" >&2
  exit 1
}

warn() {
  printf '%s: warning: %s\n' "$(basename "$0")" "$*" >&2
}

# Print KEY's value from .env.local, without one pair of surrounding quotes. Reads the file
# only (not the environment) and never sources it: values may contain `$`, e.g. bcrypt
# hashes. The first assignment wins. Returns 1 when the file or the key is missing.
env_local_get() {
  local want="$1" line value
  [ -f "$ENV_LOCAL" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      "$want="*)
        value="${line#*=}"
        case "$value" in
          \'*\') value="${value#\'}"; value="${value%\'}" ;;
          \"*\") value="${value#\"}"; value="${value%\"}" ;;
        esac
        printf '%s' "$value"
        return 0
        ;;
    esac
  done <"$ENV_LOCAL"
  return 1
}

# ARCHITECTURE §2/§11: .env.local holds secrets and must be readable only by its owner.
warn_env_local_perms() {
  [ -f "$ENV_LOCAL" ] || return 0
  if [ -n "$(find "$ENV_LOCAL" -maxdepth 0 \( -perm -040 -o -perm -004 \) -print)" ]; then
    warn ".env.local can be read by other users on this computer; run: chmod 600 .env.local"
  fi
}

# Export the keys the backup scripts need from .env.local, WITHOUT overriding variables that
# are already set in the environment (exported variables win over the file).
load_env_local() {
  local key value
  [ -f "$ENV_LOCAL" ] || return 0
  warn_env_local_perms
  for key in DATABASE_URL DATA_DIR BACKUP_DIR BACKUP_PASSPHRASE BACKUP_RETENTION_DAYS; do
    if [ -z "${!key+x}" ] && value="$(env_local_get "$key")"; then
      printf -v "$key" '%s' "$value"
      export "${key?}"
    fi
  done
}

# Resolve a possibly-relative path against the repo root (not the caller's cwd).
abs_path() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *) printf '%s\n' "$REPO_ROOT/${1#./}" ;;
  esac
}

# DATA_DIR as an absolute path: the environment, then .env.local, then ./data.
resolve_data_dir() {
  local dir="${DATA_DIR:-}"
  [ -n "$dir" ] || dir="$(env_local_get DATA_DIR || true)"
  abs_path "${dir:-./data}"
}

# The host's IANA time zone (e.g. Asia/Kolkata), or UTC when it cannot be found.
detect_host_tz() {
  local tz="" target
  if [ -L /etc/localtime ]; then
    target="$(readlink /etc/localtime)"
    case "$target" in */zoneinfo/*) tz="${target#*/zoneinfo/}" ;; esac
  fi
  if [ -z "$tz" ] && command -v timedatectl >/dev/null 2>&1; then
    tz="$(timedatectl show -p Timezone --value 2>/dev/null || true)"
  fi
  if [ -z "$tz" ] && [ -r /etc/timezone ]; then
    tz="$(head -n 1 /etc/timezone)"
  fi
  tz="${tz#posix/}"
  tz="${tz#right/}"
  case "$tz" in
    '' | *[!A-Za-z0-9_+/-]*) tz=UTC ;;
  esac
  printf '%s\n' "$tz"
}

# Escape a string for use inside a JSON string literal.
json_escape() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  printf '%s' "$s"
}
