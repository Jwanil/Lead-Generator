#!/usr/bin/env bash
# Shared helpers for start.sh, backup.sh and restore.sh. Sourced, not executed.
# Keep it bash 3.2 compatible (macOS /bin/bash).

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Overridable so tests can point the helpers at a temp file.
ENV_LOCAL="${LEADGEN_ENV_LOCAL:-$REPO_ROOT/.env.local}"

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

# Write KEY='VALUE' over the first KEY= line of .env.local (or append it when there is none),
# via a temp file in the same directory and mv: atomic, and portable (no `sed -i`, which
# differs on macOS). Other lines, including comments and later KEY= lines, are kept as they are.
# The temp file is created by mktemp, so the result is mode 600.
env_local_replace() {
  local key="$1" value="$2" line done=0 tmp
  tmp="$(mktemp "$(dirname "$ENV_LOCAL")/.env.local.XXXXXX")" || die "cannot write next to $ENV_LOCAL"
  if [ -f "$ENV_LOCAL" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in
        "$key="*)
          if [ "$done" -eq 0 ]; then
            printf "%s='%s'\n" "$key" "$value"
            done=1
            continue
          fi
          ;;
      esac
      printf '%s\n' "$line"
    done <"$ENV_LOCAL" >"$tmp"
  fi
  [ "$done" -eq 1 ] || printf "%s='%s'\n" "$key" "$value" >>"$tmp"
  mv "$tmp" "$ENV_LOCAL"
}

# Set KEY='VALUE' in .env.local only when KEY has no value yet. A key with a value is never
# rewritten. An empty placeholder line (`KEY=`, as copied from .env.example) is filled in place,
# so the file never holds two assignments for one key; otherwise the line is appended. Creates
# the file (mode 600) when it does not exist.
env_local_set() {
  local key="$1" value="$2" current
  if current="$(env_local_get "$key")"; then
    [ -z "$current" ] || return 0
    env_local_replace "$key" "$value"
    return 0
  fi
  if [ ! -f "$ENV_LOCAL" ]; then
    (umask 077 && : >"$ENV_LOCAL") || die "cannot create $ENV_LOCAL"
  fi
  # Do not glue the new line onto a last line that has no trailing newline.
  if [ -s "$ENV_LOCAL" ] && [ -n "$(tail -c 1 "$ENV_LOCAL")" ]; then
    printf '\n' >>"$ENV_LOCAL"
  fi
  printf "%s='%s'\n" "$key" "$value" >>"$ENV_LOCAL"
}

# Generate POSTGRES_PASSWORD and REDIS_PASSWORD in .env.local when they are missing (hex, so
# they never need URL-encoding), then point DATABASE_URL, DATABASE_URL_TEST and REDIS_URL at
# them, but only when a URL line is missing, empty or still the Phase 0 default (the
# passwordless 127.0.0.1 URLs, on any port). A URL you changed yourself is never touched.
# Running it again changes nothing.
ensure_generated_secrets() {
  local pg rd key current default_re port db value
  command -v openssl >/dev/null 2>&1 || die "openssl is required to generate the database passwords"
  pg="$(env_local_get POSTGRES_PASSWORD || true)"
  if [ -z "$pg" ]; then
    pg="$(openssl rand -hex 24)" || die "openssl rand failed"
    env_local_set POSTGRES_PASSWORD "$pg"
  fi
  rd="$(env_local_get REDIS_PASSWORD || true)"
  if [ -z "$rd" ]; then
    rd="$(openssl rand -hex 24)" || die "openssl rand failed"
    env_local_set REDIS_PASSWORD "$rd"
  fi

  for key in DATABASE_URL DATABASE_URL_TEST REDIS_URL; do
    current="$(env_local_get "$key" || true)"
    case "$key" in
      DATABASE_URL) db=leadgen ;;
      DATABASE_URL_TEST) db=leadgen_test ;;
      REDIS_URL) db="" ;;
    esac
    if [ "$key" = REDIS_URL ]; then
      default_re='^redis://127\.0\.0\.1:([0-9]+)/?$'
    else
      default_re="^postgres://leadgen:leadgen@127\\.0\\.0\\.1:([0-9]+)/${db}\$"
    fi
    port=""
    if [ -n "$current" ]; then
      if [[ "$current" =~ $default_re ]]; then
        port="${BASH_REMATCH[1]}"
      else
        # Yours: leave it. Warn if it still carries the old password, which stops working.
        case "$current" in
          *://leadgen:leadgen@*) warn "$key in .env.local still uses the old 'leadgen' password; change it to POSTGRES_PASSWORD from .env.local" ;;
        esac
        continue
      fi
    fi
    if [ "$key" = REDIS_URL ]; then
      value="redis://:${rd}@127.0.0.1:${REDIS_PORT:-${port:-6379}}"
    else
      value="postgres://leadgen:${pg}@127.0.0.1:${POSTGRES_PORT:-${port:-5432}}/${db}"
    fi
    env_local_replace "$key" "$value"
  done
}

# Export POSTGRES_PASSWORD and REDIS_PASSWORD from .env.local for docker compose, which
# interpolates them into docker-compose.yml (they are not passed on any command line).
export_compose_secrets() {
  local key value
  for key in POSTGRES_PASSWORD REDIS_PASSWORD; do
    if value="$(env_local_get "$key")" && [ -n "$value" ]; then
      printf -v "$key" '%s' "$value"
      export "${key?}"
    fi
  done
}

# Set the leadgen role's password to POSTGRES_PASSWORD inside the running postgres container.
# A volume created before the passwords were generated keeps its old password, so this runs
# on every start; running it again is harmless. The statement goes on stdin over the
# container's trusted local socket, so the password never appears in any argv.
sync_postgres_password() {
  [ -n "${POSTGRES_PASSWORD:-}" ] || die "POSTGRES_PASSWORD is not set"
  printf "ALTER ROLE leadgen PASSWORD '%s';\n" "$POSTGRES_PASSWORD" |
    docker compose exec -T postgres psql -X -q -U leadgen -d leadgen -v ON_ERROR_STOP=1 >/dev/null ||
    die "could not set the leadgen role's password in the postgres container"
}

# Split a postgres URL for the pg tools: export PGPASSWORD (percent-decoded) and set
# PG_URL_NOPASS to the URL with the password removed, so the password never appears in the
# argv of pg_dump, pg_restore or psql (visible in `ps`). A URL without a password is left as
# it is and PGPASSWORD is not touched.
# shellcheck disable=SC2034 # PG_URL_NOPASS is read by the scripts that source this file
pg_split_url() {
  local url="$1" rest authority userinfo hostpart user pass decoded="" ch
  PG_URL_NOPASS="$url"
  case "$url" in
    *://*) ;;
    *) return 0 ;;
  esac
  rest="${url#*://}"
  authority="${rest%%/*}"
  case "$authority" in
    *@*) ;;
    *) return 0 ;;
  esac
  userinfo="${authority%@*}"
  hostpart="${rest#"$userinfo"@}"
  case "$userinfo" in
    *:*) ;;
    *) return 0 ;;
  esac
  user="${userinfo%%:*}"
  pass="${userinfo#*:}"
  # Percent-decode %XX (byte by byte, so UTF-8 sequences decode too).
  while [ -n "$pass" ]; do
    case "$pass" in
      %[0-9A-Fa-f][0-9A-Fa-f]*)
        # shellcheck disable=SC2059 # the format is a \xHH escape built from two hex digits
        printf -v ch "\\x${pass:1:2}"
        decoded="$decoded$ch"
        pass="${pass:3}"
        ;;
      *)
        decoded="$decoded${pass:0:1}"
        pass="${pass:1}"
        ;;
    esac
  done
  PGPASSWORD="$decoded"
  export PGPASSWORD
  PG_URL_NOPASS="${url%%://*}://${user}@${hostpart}"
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
