#!/usr/bin/env bash
# Encrypted Postgres backup. See docs/runbooks/backups.md. Needs pg_dump 16+ and openssl; no Node.
set -euo pipefail
umask 077

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_env_local

[ -n "${BACKUP_PASSPHRASE:-}" ] || die "BACKUP_PASSPHRASE is not set; refusing to write an unencrypted backup"
[ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL is not set"
# The password goes to pg_dump through PGPASSWORD, never on its command line (visible in `ps`).
pg_split_url "$DATABASE_URL"

DATA_DIR="$(resolve_data_dir)"
BACKUP_DIR="$(abs_path "${BACKUP_DIR:-$DATA_DIR/backups}")"
# The System page reads the status from <DATA_DIR>/backups/last-backup.json wherever the
# backups themselves go (an external drive, say); `dir` records where that was.
STATUS_DIR="$DATA_DIR/backups"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
case "$RETENTION_DAYS" in '' | *[!0-9]*) die "BACKUP_RETENTION_DAYS must be a non-negative integer" ;; esac

mkdir -p "$BACKUP_DIR" "$STATUS_DIR"
name="leadgen-$(date +%Y%m%d-%H%M%S).dump.enc"
final="$BACKUP_DIR/$name"
# Trailing X's: macOS mktemp only replaces X's at the end of the template.
tmp="$(mktemp "$BACKUP_DIR/.backup.XXXXXX")"
meta_tmp=""
cleanup() { rm -f "$tmp" ${meta_tmp:+"$meta_tmp"}; }
trap cleanup EXIT

# pipefail makes a pg_dump (or openssl) failure fail the whole pipeline. The digest is pinned
# so a change of openssl default cannot make old backups unreadable (restore.sh pins it too).
pg_dump --format=custom "$PG_URL_NOPASS" |
  openssl enc -aes-256-cbc -md sha256 -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE >"$tmp"

[ -s "$tmp" ] || die "backup is empty"
mv "$tmp" "$final"

bytes="$(wc -c <"$final" | tr -d ' ')"
meta_tmp="$(mktemp "$STATUS_DIR/.last-backup.XXXXXX")"
printf '{ "at": "%s", "file": "%s", "bytes": %s, "dir": "%s" }\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(json_escape "$name")" "$bytes" "$(json_escape "$BACKUP_DIR")" >"$meta_tmp"
mv "$meta_tmp" "$STATUS_DIR/last-backup.json"
meta_tmp=""

# Retention: delete backups older than N days (-mtime +N means 'N+1 days or older').
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'leadgen-*.dump.enc' -mtime "+$RETENTION_DAYS" -delete
# Temp files left by interrupted runs. A run still in progress is far younger than a day.
find "$BACKUP_DIR" -maxdepth 1 -type f -name '.backup.*' -mmin +1440 -delete
find "$STATUS_DIR" -maxdepth 1 -type f -name '.last-backup.*' -mmin +1440 -delete

echo "backup written: $final ($bytes bytes)"
