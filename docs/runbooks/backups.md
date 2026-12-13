# Backups and restore

`scripts/backup.sh` writes an AES-256 encrypted `pg_dump` (custom format) of `DATABASE_URL` to
`$BACKUP_DIR/leadgen-YYYYmmdd-HHMMSS.dump.enc`. It then writes the status file
`<DATA_DIR>/backups/last-backup.json` (`at`, `file`, `bytes` and `dir`, the absolute backup
directory), which the System health page reads, wherever `BACKUP_DIR` points. Backups older than
`BACKUP_RETENTION_DAYS` (default 30) are deleted, and so are temp files left by interrupted runs
that are more than a day old.

The backup and restore scripts are plain bash. They need `bash`, the PostgreSQL client tools
(`pg_dump`, `pg_restore`, `psql`) and `openssl`, but not Node or pnpm. They read `.env.local`
themselves. `pnpm backup` and `pnpm restore` are shortcuts for them.

## Requirement: PostgreSQL 16 client tools

The database is PostgreSQL 16, so `pg_dump` and `pg_restore` must be **version 16 or newer**.
Version 16 itself is the safest, because PostgreSQL does not guarantee that a newer
`pg_restore` can load into an older server. Check with `pg_dump --version`. An older `pg_dump`
fails with:

```text
pg_dump: error: aborting because of server version mismatch
pg_dump: detail: server version: 16.x; pg_dump version: 14.x
```

and a `pg_restore` older than the `pg_dump` that made the file fails with
`unsupported version (...) in file header`.

Ubuntu, Debian and WSL2 (the distribution's own package may be older, so use the PostgreSQL
apt repository, PGDG):

```bash
sudo apt install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh
sudo apt install -y postgresql-client-16
/usr/lib/postgresql/16/bin/pg_dump --version
```

macOS (Homebrew): both formulas below are keg-only, so Homebrew does not put them on your PATH.

```bash
brew install postgresql@16      # client tools 16 (the server is installed but not started)
echo 'export PATH="$(brew --prefix postgresql@16)/bin:$PATH"' >> ~/.zprofile
```

`brew install libpq` is a lighter option (client tools only), but it tracks the newest major
version, which is newer than the server. Its directory is `$(brew --prefix libpq)/bin`. The
prefix is `/opt/homebrew/opt/...` on Apple Silicon and `/usr/local/opt/...` on Intel Macs.

## Configure

Set these in the repo-root `.env.local` (variables you export in the shell win over the file):

- `BACKUP_PASSPHRASE` (required). Store a copy somewhere other than this machine. If you lose
  it, the backups cannot be read.
- `BACKUP_DIR` (default `<DATA_DIR>/backups`; relative paths resolve against the repo root).
- `BACKUP_RETENTION_DAYS` (default 30).
- `DATABASE_URL`. It must reach Postgres from the host. With `pnpm start` that is
  `postgres://leadgen:leadgen@127.0.0.1:5432/leadgen`, or with your `POSTGRES_PORT` if you
  changed it.

Run it by hand with `pnpm backup` (or `bash scripts/backup.sh`).

## Nightly schedule

cron and launchd do not load your shell profile, so `pnpm`, Homebrew and nvm are not on their
PATH. Call the script with `bash` and an absolute path (it needs no Node), and set a PATH that
includes the PostgreSQL 16 client directory. Replace `/home/you/lead-generator` with the
absolute path of your checkout. Postgres must be running at that time (`pnpm start`, or
`pnpm dev:deps`).

### cron (Linux, WSL2)

`crontab -e`, then:

```cron
PATH=/usr/lib/postgresql/16/bin:/usr/local/bin:/usr/bin:/bin
15 2 * * * /bin/bash /home/you/lead-generator/scripts/backup.sh >> /home/you/lead-generator/data/logs/backup.log 2>&1
```

The log directory must exist (`pnpm start` creates `data/logs`; otherwise run
`mkdir -p data/logs`). On WSL2 the cron service does not start by itself: run
`sudo service cron start`, or turn on systemd in `/etc/wsl.conf`. cron does not catch up on a
run it missed while the computer was off or asleep.

### launchd (macOS)

Save as `~/Library/LaunchAgents/com.leadgen.backup.plist`, changing `/Users/you/lead-generator`
to the absolute path of your checkout:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.leadgen.backup</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>/Users/you/lead-generator/scripts/backup.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/opt/postgresql@16/bin:/usr/local/opt/postgresql@16/bin:/opt/homebrew/opt/libpq/bin:/usr/local/opt/libpq/bin:/usr/bin:/bin</string>
  </dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>15</integer></dict>
  <key>StandardOutPath</key><string>/Users/you/lead-generator/data/logs/backup.log</string>
  <key>StandardErrorPath</key><string>/Users/you/lead-generator/data/logs/backup.log</string>
</dict>
</plist>
```

Load it with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.leadgen.backup.plist`
and test it now with `launchctl kickstart gui/$(id -u)/com.leadgen.backup`, then read
`data/logs/backup.log`. launchd runs a missed job when the Mac wakes. If the backups go to an
external drive, macOS may ask you to allow `bash` to access removable volumes (System Settings >
Privacy & Security).

## External drive

Set `BACKUP_DIR=/Volumes/Backup/leadgen` (macOS) or `BACKUP_DIR=/mnt/d/leadgen-backups` (WSL2)
in `.env.local`. If the drive is not mounted, the script either fails (the directory cannot be
created) or creates the directory on the local disk and writes the backup there. To check, the
System page shows where the last backup was saved ("Saved in ..."). The same path is in `dir` in
`data/backups/last-backup.json`.

## Restore

```sh
pnpm restore /path/to/leadgen-YYYYmmdd-HHMMSS.dump.enc          # prints the target, exits 1
pnpm restore /path/to/leadgen-YYYYmmdd-HHMMSS.dump.enc --yes    # actually restores
```

The restore drops and recreates every table in `DATABASE_URL` from the backup, in a single
transaction, so a failed restore leaves the database as it was. Opt-outs are permanent
(AGENTS.md rule 4): suppression rows recorded after the backup are saved first and re-inserted
afterwards, and the script reports how many it kept.

Stop the web app and the worker first, but leave Postgres running:

- Docker (`pnpm start`): `docker compose stop web worker`. Do not use `pnpm stop`, which stops
  Postgres too. Afterwards, `pnpm start` brings everything back.
- `pnpm dev`: stop it (Ctrl-C). Postgres from `pnpm dev:deps` stays up.

## Monthly restore drill

An untested backup is not a backup. Once a month, restore the latest backup into a scratch
database and compare it with the live one. These commands use full URLs over TCP to 127.0.0.1
as the `leadgen` user, so they also work when Postgres runs in Docker. Change the port if you
set `POSTGRES_PORT`.

```bash
PG=postgres://leadgen:leadgen@127.0.0.1:5432
psql "$PG/postgres" -c 'CREATE DATABASE leadgen_drill'
DATABASE_URL="$PG/leadgen_drill" pnpm restore data/backups/leadgen-YYYYmmdd-HHMMSS.dump.enc --yes
for t in app_user country_policy campaign company lead suppression; do
  printf '%-15s drill=%s live=%s\n' "$t" \
    "$(psql "$PG/leadgen_drill" -Atc "SELECT count(*) FROM $t")" \
    "$(psql "$PG/leadgen" -Atc "SELECT count(*) FROM $t")"
done
psql "$PG/postgres" -c 'DROP DATABASE leadgen_drill'
```

The live counts can be higher than the drill's if rows were added since the backup. A drill
count that is higher than the live count, or a restore error, needs a look.
