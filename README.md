# Lead generator

A local-only lead generation tool for a web and software agency. It discovers businesses in India and the US through official APIs, audits their public websites, scores how likely they are to need our services, and drafts personalised outreach emails that a human reviews and approves before anything is sent. Everything runs on one computer and listens on `127.0.0.1` only: no cloud hosting, no tunnels, no public webhooks. Phase 0 (this repo state) provides the monorepo, database, sign-in, the Docker stack, backups and CI. See `ARCHITECTURE.md`, `PLAN.md` and `AGENTS.md` for the design, phases and rules.

## Prerequisites

- Node **22.9 or newer** (the scripts use `--env-file-if-exists`) and pnpm 10 (`corepack enable` picks the pinned version)
- Docker with **Compose 2.24 or newer** (`docker compose version`; older versions reject the optional `env_file` in `docker-compose.yml`). Postgres 16 and Redis 7 run in containers.
- `psql`, `pg_dump`/`pg_restore` **16 or newer** and `openssl` on the host (backups, restore and secret generation; see `docs/runbooks/backups.md` for install hints)

## First run

```bash
pnpm install
install -m 600 .env.example .env.local   # readable only by you: it holds secrets
```

Edit `.env.local` (repo root):

1. `AUTH_SECRET`: generate with `openssl rand -base64 32`.
2. `ADMIN_EMAIL`: the staff sign-in email.
3. `ADMIN_PASSWORD_HASH`: run the command below; it asks for the password twice without showing it (so it never lands in your shell history):

   ```bash
   pnpm --filter @leadgen/web hash-password
   ```

   A bcrypt hash contains `$` characters, so paste it **single-quoted** in `.env.local`:
   `ADMIN_PASSWORD_HASH='$2b$12$...'`. `pnpm start` passes `.env.local` to Docker Compose, and the backup scripts read it without shell expansion and strip the surrounding quotes. An unquoted or double-quoted value may be expanded and break sign-in.
4. `BACKUP_PASSPHRASE`: required for `pnpm backup`; keep a copy off this machine.

You do not set the database passwords. On the first `pnpm start` (or `pnpm dev:deps`), the scripts generate `POSTGRES_PASSWORD` and `REDIS_PASSWORD` into `.env.local` (`openssl rand -hex 24`) and rewrite `DATABASE_URL`, `DATABASE_URL_TEST` and `REDIS_URL` to use them, but only lines that are missing or still hold the defaults from `.env.example`. A URL you changed yourself is left alone. The passwords are never regenerated. Redis reads its password from a file inside the container, and the backup scripts pass the Postgres password through `PGPASSWORD`, so neither shows up in `ps`.

Upgrading an existing install: Docker volumes created before this change still have the old `leadgen` Postgres password. The next `pnpm start` (or `pnpm dev:deps`) sets the generated one with `ALTER ROLE` inside the container, so nothing else is needed.

Then start everything:

```bash
pnpm start
```

This checks `.env.local` (it refuses to start if `AUTH_SECRET`, `ADMIN_EMAIL` or `ADMIN_PASSWORD_HASH` is missing or the hash is malformed, and warns if the file is readable by other users), builds the images, starts Postgres, Redis, the migration job, web and worker, waits for the health check and prints the URL (default `http://127.0.0.1:3000`). The migration job also creates the reference data: the admin user for `ADMIN_EMAIL` and the draft country policies (email off until legal review). No fake data is loaded. Sign in with `ADMIN_EMAIL` and your password. Stop with `pnpm stop`. If sign-in fails, `docker compose --profile app logs web` names any sign-in setting that is missing or malformed.

Dates on the dashboard use this computer's time zone: `pnpm start` detects it and passes it to the containers (set `TZ` in `.env.local` to override).

Optional host-port overrides if a default port is taken: `POSTGRES_PORT` (5432), `REDIS_PORT` (6379), `WEB_PORT` (3000). Export them in your shell (Compose reads them from the environment). The first `pnpm start` / `pnpm dev:deps` writes the ports you exported into the generated URLs. If you change `POSTGRES_PORT` or `REDIS_PORT` later, also change the port in `DATABASE_URL` / `REDIS_URL` in `.env.local`, because `pnpm dev`, `pnpm db:migrate` and the backup scripts run on the host and use those URLs. Environment variables you export win over values in `.env.local`.

`docker compose up -d` on its own starts only Postgres and Redis; the app containers (migrate, web, worker) are in the `app` profile that `pnpm start` and `pnpm stop` enable.

## Development workflow

Run the app from source with only the databases in Docker:

```bash
pnpm dev:deps      # start Postgres + Redis only
pnpm db:migrate    # apply migrations + reference data (admin user, draft country policies)
pnpm db:seed       # optional, DEV ONLY: fake campaigns, companies and leads (IN and US)
pnpm dev           # web + worker with reload
```

`pnpm db:seed` writes fake businesses into whatever `DATABASE_URL` points at. Use it only on a development database, never on the one you use for real work.

Before finishing any change: `pnpm lint && pnpm typecheck && pnpm test`. CI also runs `pnpm format:check`, `pnpm build` and `pnpm test:e2e`.

### Tests

`pnpm test` uses the `leadgen_test` database (`DATABASE_URL_TEST`) and creates it if it is missing. A fresh Docker volume also creates it. To create it by hand in an existing volume:

```bash
docker compose exec -T postgres psql -U leadgen -d leadgen -c 'CREATE DATABASE leadgen_test'
```

`pnpm test:e2e` builds and starts the web app on port 3000 against its own `leadgen_e2e` database, which it creates and migrates, and Redis database 15.

Running several checkouts at once (for example git worktrees) against one Postgres and Redis: give each its own values for these optional, test-only variables, exported in the shell (see "Test isolation" in `.env.example`):

| Variable | Effect | Default |
| --- | --- | --- |
| `TEST_DB_SUFFIX` | Appended to every test database name: `_w3` gives `leadgen_test_w3`, `leadgen_worker_test_w3`, `leadgen_web_test_w3`, `leadgen_backup_test_w3`, `leadgen_e2e_w3`. `_` plus lower-case letters and digits. | empty |
| `TEST_REDIS_DB` | Redis database index (0–15) for tests and the e2e server. Use 1–14 per worktree. | Vitest: `REDIS_URL`'s (0); e2e: 15 |
| `E2E_PORT` | Port of the `pnpm test:e2e` web server. | 3000 |

```bash
TEST_DB_SUFFIX=_w3 TEST_REDIS_DB=3 E2E_PORT=3003 pnpm test && TEST_DB_SUFFIX=_w3 TEST_REDIS_DB=3 E2E_PORT=3003 pnpm test:e2e
```

Turbo runs tasks in strict env mode: a variable you export only reaches `pnpm test`, `pnpm dev` and the other turbo tasks if it is listed in `globalPassThroughEnv` in `turbo.json` (for example `DATABASE_URL`, `LOG_LEVEL`, `DATA_DIR`, `TZ`, `NODE_ENV`). Add new ones there.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm install` | Install dependencies |
| `pnpm start` / `pnpm stop` | Build and start / stop the whole stack in Docker |
| `pnpm dev:deps` | Start Postgres and Redis only |
| `pnpm dev` | Web and worker in watch mode |
| `pnpm build` | Build all packages |
| `pnpm db:generate` | Generate a migration from schema changes |
| `pnpm db:migrate` | Apply migrations and the reference data (admin user, draft country policies) |
| `pnpm db:seed` | Dev only: load fake campaigns, companies and leads |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm test:e2e` | End-to-end tests (Playwright) |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript |
| `pnpm format` / `pnpm format:check` | Prettier write / check |
| `pnpm backup` | Encrypted database backup |
| `pnpm restore <file> --yes` | Restore a backup (replaces the database) |

For e2e you can point Playwright at an existing browser with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` (optional, see `.env.example`).

## Where data lives

Files the app writes are under `./data/` (git-ignored; `DATA_DIR` in `.env.local` moves it, and `pnpm start` mounts the same directory into the containers): `data/logs`, `data/screenshots`, `data/exports`, `data/backups`. Backups can go elsewhere (`BACKUP_DIR`), but their status file stays in `data/backups/last-backup.json`. Postgres and Redis data live in Docker volumes (`pgdata`, `redisdata`). Secrets live only in `.env.local`, which is never committed and should be readable only by you (`chmod 600 .env.local`).

## Docs

- `ARCHITECTURE.md`, `PLAN.md`, `AGENTS.md`, `RESOURCES.md`: design, phases, working rules, approved libraries
- `docs/runbooks/backups.md`: backups, schedule, restore
- `docs/runbooks/google-cloud-setup.md`: Google Cloud project, API key, quotas
- Compliance (all DRAFT, pending counsel review):
  - `docs/compliance/privacy-notice.md`
  - `docs/compliance/legal-review-checklist.md`
  - `docs/compliance/company-details.md`
  - `docs/compliance/lia-uk-eu.md`

Email stays disabled for every country until its `country_policy` row has been reviewed; see the legal review checklist.
