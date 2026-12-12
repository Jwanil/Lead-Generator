# Backups and restore

`scripts/backup.sh` writes an AES-256 encrypted `pg_dump` (custom format) of `DATABASE_URL` to
`$BACKUP_DIR/leadgen-YYYYmmdd-HHMMSS.dump.enc` and updates `last-backup.json` (read by the System
health page). Files older than `BACKUP_RETENTION_DAYS` (default 30) are deleted.

## Configure

Set in the repo-root `.env.local` (exported variables win over the file):

- `BACKUP_PASSPHRASE` (required). Store a copy somewhere other than this machine. Lose it and the
  backups are unreadable.
- `BACKUP_DIR` (default `<DATA_DIR>/backups`; relative paths resolve against the repo root).
- `BACKUP_RETENTION_DAYS` (default 30).

Run manually: `pnpm backup`.

## Nightly schedule

Cron (Linux / WSL2; WSL2 needs the cron service running: `sudo service cron start`):

```cron
15 2 * * * cd /path/to/lead-generator && pnpm backup >> data/logs/backup.log 2>&1
```

launchd (macOS), `~/Library/LaunchAgents/com.leadgen.backup.plist`, then
`launchctl load ~/Library/LaunchAgents/com.leadgen.backup.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.leadgen.backup</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string><string>-lc</string>
    <string>cd /path/to/lead-generator &amp;&amp; pnpm backup</string>
  </array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>15</integer></dict>
  <key>StandardOutPath</key><string>/path/to/lead-generator/data/logs/backup.log</string>
  <key>StandardErrorPath</key><string>/path/to/lead-generator/data/logs/backup.log</string>
</dict>
</plist>
```

## External drive

Set `BACKUP_DIR=/Volumes/Backup/leadgen` (macOS) or `/mnt/d/leadgen-backups` (WSL2) in
`.env.local`. If the drive is not mounted the script creates the directory on the local disk
instead, so check `last-backup.json` on the System page to confirm the drive is in use.

## Restore

```sh
pnpm restore -- /path/to/leadgen-YYYYmmdd-HHMMSS.dump.enc          # prints the target, exits 1
pnpm restore -- /path/to/leadgen-YYYYmmdd-HHMMSS.dump.enc --yes    # actually restores
```

Restore drops and recreates every table in `DATABASE_URL`. Stop the web app and worker first.

## Monthly restore drill

An untested backup is not a backup. Once a month:

1. `createdb leadgen_drill` (or any scratch DB).
2. `DATABASE_URL=postgres://leadgen:leadgen@127.0.0.1:5432/leadgen_drill pnpm restore -- <latest file> --yes`
3. `psql leadgen_drill -c 'select count(*) from leads'` and compare with production.
4. `dropdb leadgen_drill`.
