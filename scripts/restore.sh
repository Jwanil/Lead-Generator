#!/usr/bin/env bash
# Restore an encrypted backup into DATABASE_URL. DESTRUCTIVE: requires --yes.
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

# Show the target without credentials.
target="$(printf '%s' "$DATABASE_URL" | sed -E 's#(://)[^@/]*@#\1#')"

if [ "$yes" -ne 1 ]; then
  {
    echo "This will OVERWRITE the database at: $target"
    echo "Existing tables are dropped and replaced with the contents of: $file"
    echo "Re-run with --yes to proceed."
  } >&2
  exit 1
fi

echo "restoring $file into $target"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$file" |
  pg_restore --clean --if-exists --no-owner --exit-on-error --dbname "$DATABASE_URL"
echo "restore complete"
