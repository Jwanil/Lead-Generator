#!/usr/bin/env bash
# Restore an encrypted backup into DATABASE_URL. DESTRUCTIVE: requires --yes.
# The restore runs in one transaction, so a failure leaves the database as it was.
# Suppression is permanent (AGENTS.md rule 4): opt-outs recorded after the backup are saved
# before the restore and re-inserted afterwards.
set -euo pipefail
umask 077

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_env_local

yes=0
file=""
for arg in "$@"; do
  case "$arg" in
    --yes) yes=1 ;;
    --) ;; # bare separator left by `pnpm restore -- <file>`; ignore it
    -*) die "unknown option: $arg (usage: restore.sh <file> --yes)" ;;
    *) [ -z "$file" ] || die "only one backup file may be given"; file="$arg" ;;
  esac
done

[ -n "$file" ] || die "usage: restore.sh <file.dump.enc> --yes"
[ -f "$file" ] || die "backup file not found: $file"
[ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL is not set"
[ -n "${BACKUP_PASSPHRASE:-}" ] || die "BACKUP_PASSPHRASE is not set"
# The password goes to psql and pg_restore through PGPASSWORD, never on their command lines.
pg_split_url "$DATABASE_URL"

# Show the target without credentials.
target="$(printf '%s' "$DATABASE_URL" | sed -E 's#(://)[^@/]*@#\1#')"

if [ "$yes" -ne 1 ]; then
  {
    echo "This will OVERWRITE the database at: $target"
    echo "Existing tables are dropped and replaced with the contents of: $file"
    echo "Suppression rows recorded after the backup are kept."
    echo "Re-run with --yes to proceed."
  } >&2
  exit 1
fi

psql_q() { psql -X -q -v ON_ERROR_STOP=1 -d "$PG_URL_NOPASS" "$@"; }
COLUMNS_SQL="id, email, domain, reason, created_at"

# 1. Save the current suppression rows (if the table exists yet).
STATUS_DIR="$(resolve_data_dir)/backups"
keep=""
cleanup() { [ -z "$keep" ] || rm -f "$keep"; }
trap cleanup EXIT
if [ "$(psql_q -At -c "SELECT to_regclass('public.suppression') IS NOT NULL")" = "t" ]; then
  mkdir -p "$STATUS_DIR"
  keep="$(mktemp "$STATUS_DIR/.suppression-keep.XXXXXX")"
  psql_q -c "COPY (SELECT $COLUMNS_SQL FROM public.suppression) TO STDOUT" >"$keep"
fi

# 2. Restore in a single transaction.
echo "restoring $file into $target"
openssl enc -d -aes-256-cbc -md sha256 -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$file" |
  pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error --dbname "$PG_URL_NOPASS"

# 3. Re-insert saved suppression rows the backup does not have (matched on id). Inserts are
# allowed by the append-only trigger.
if [ -n "$keep" ] && [ -s "$keep" ]; then
  if ! kept="$(
    {
      echo "CREATE TEMP TABLE suppression_keep (LIKE public.suppression);"
      echo "COPY suppression_keep ($COLUMNS_SQL) FROM STDIN;"
      cat "$keep"
      printf '%s\n' '\.'
      echo "WITH ins AS (INSERT INTO public.suppression ($COLUMNS_SQL)"
      echo "  SELECT $COLUMNS_SQL FROM suppression_keep k"
      echo "  WHERE NOT EXISTS (SELECT 1 FROM public.suppression s WHERE s.id = k.id)"
      echo "  RETURNING 1) SELECT count(*) FROM ins;"
    } | psql_q -At -1
  )"; then
    saved="$STATUS_DIR/suppression-not-reapplied-$(date +%Y%m%d-%H%M%S).copy"
    mv "$keep" "$saved"
    keep=""
    die "the backup was restored, but re-inserting the current suppression rows failed. They are saved in $saved (COPY text format: $COLUMNS_SQL). Insert them before sending anything."
  fi
  echo "kept $kept suppression row(s) recorded after the backup"
fi
echo "restore complete"
