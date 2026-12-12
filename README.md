# Lead generator

A local-only lead generation tool for a web and software agency. It discovers businesses in India and the US through official APIs, audits their public websites, scores how likely they are to need our services, and drafts personalised outreach emails that a human reviews and approves before anything is sent. Everything runs on one computer and listens on `127.0.0.1` only: no cloud hosting, no tunnels, no public webhooks. Phase 0 (this repo state) provides the monorepo, database, sign-in, the Docker stack, backups and CI. See `ARCHITECTURE.md`, `PLAN.md` and `AGENTS.md` for the design, phases and rules.

## Prerequisites

- Node 22 and pnpm 10 (`corepack enable` picks the pinned version)
- Docker with Compose v2 (Postgres 16 and Redis 7 run in containers)
- `psql`, `pg_dump` and `openssl` on the host (backups, restore and secret generation)

## First run

```bash
pnpm install
cp .env.example .env.local
```

Edit `.env.local` (repo root):

1. `AUTH_SECRET`: generate with `openssl rand -base64 32`.
2. `ADMIN_EMAIL`: the staff sign-in email.
3. `ADMIN_PASSWORD_HASH`: the password is read from stdin, never from argv:

   ```bash
   printf '%s' 'your password' | pnpm --filter @leadgen/web hash-password
   ```

   A bcrypt hash contains `$` characters, so paste it **single-quoted** in `.env.local`:
   `ADMIN_PASSWORD_HASH='$2b$12$...'`. `pnpm start` passes `.env.local` to Docker Compose, and the backup scripts read it without shell expansion and strip the surrounding quotes. An unquoted or double-quoted value may be expanded and break sign-in.
4. `BACKUP_PASSPHRASE`: required for `pnpm backup`; keep a copy off this machine.

Then start everything:

```bash
pnpm start
```

This builds the images, starts Postgres, Redis, the migration job, web and worker, waits for the health check and prints the URL (default `http://127.0.0.1:3000`). Sign in with `ADMIN_EMAIL` and your password. Stop with `pnpm stop`.

Optional host-port overrides if a default port is taken: `POSTGRES_PORT` (5432), `REDIS_PORT` (6379), `WEB_PORT` (3000). Export them in your shell. Environment variables you export win over values in `.env.local`.

## Development workflow

Run the app from source with only the databases in Docker:

```bash
pnpm dev:deps      # start Postgres + Redis only
pnpm db:migrate    # apply migrations
pnpm db:seed       # fake data (IN and US), no real businesses
pnpm dev           # web + worker with reload
```

Before finishing any change: `pnpm lint && pnpm typecheck && pnpm test`. CI also runs `pnpm format:check`, `pnpm build` and `pnpm test:e2e`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm install` | Install dependencies |
| `pnpm start` / `pnpm stop` | Build and start / stop the whole stack in Docker |
| `pnpm dev:deps` | Start Postgres and Redis only |
| `pnpm dev` | Web and worker in watch mode |
| `pnpm build` | Build all packages |
| `pnpm db:generate` | Generate a migration from schema changes |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:seed` | Load fake seed data |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm test:e2e` | End-to-end tests (Playwright) |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript |
| `pnpm format` / `pnpm format:check` | Prettier write / check |
| `pnpm backup` | Encrypted database backup |
| `pnpm restore <file> --yes` | Restore a backup (replaces the database) |

For e2e you can point Playwright at an existing browser with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` (optional, see `.env.example`).

## Where data lives

Files the app writes are under `./data/` (git-ignored): `data/logs`, `data/screenshots`, `data/exports`, `data/backups`. Postgres and Redis data live in Docker volumes (`pgdata`, `redisdata`). Secrets live only in `.env.local`, which is never committed.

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
