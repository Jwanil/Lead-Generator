#!/usr/bin/env bash
# Encrypted Postgres backup. See docs/runbooks/backups.md.
set -euo pipefail
umask 077

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
load_env_local

[ -n "${BACKUP_PASSPHRASE:-}" ] || die "BACKUP_PASSPHRASE is not set; refusing to write an unencrypted backup"
[ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL is not set"

DATA_DIR="${DATA_DIR:-./data}"
BACKUP_DIR="$(abs_path "${BACKUP_DIR:-$(abs_path "$DATA_DIR")/backups}")"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
case "$RETENTION_DAYS" in '' | *[!0-9]*) die "BACKUP_RETENTION_DAYS must be a non-negative integer" ;; esac

mkdir -p "$BACKUP_DIR"
name="leadgen-$(date +%Y%m%d-%H%M%S).dump.enc"
final="$BACKUP_DIR/$name"
tmp="$(mktemp "$BACKUP_DIR/.backup-XXXXXX.tmp")"
meta_tmp=""
cleanup() { rm -f "$tmp" ${meta_tmp:+"$meta_tmp"}; }
trap cleanup EXIT

# pipefail makes a pg_dump (or openssl) failure fail the whole pipeline.
pg_dump --format=custom "$DATABASE_URL" |
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE >"$tmp"

[ -s "$tmp" ] || die "backup is empty"
mv "$tmp" "$final"

bytes="$(wc -c <"$final" | tr -d ' ')"
meta_tmp="$(mktemp "$BACKUP_DIR/.last-backup-XXXXXX.tmp")"
printf '{ "at": "%s", "file": "%s", "bytes": %s }\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$name" "$bytes" >"$meta_tmp"
mv "$meta_tmp" "$BACKUP_DIR/last-backup.json"
meta_tmp=""

# Retention: delete backups older than N days (-mtime +N means 'N+1 days or older').
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'leadgen-*.dump.enc' -mtime "+$RETENTION_DAYS" -delete

echo "backup written: $final ($bytes bytes)"
