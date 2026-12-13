# Foundations implementation plan (PLAN.md phase 0)

Spec: `ARCHITECTURE.md` (design authority), `AGENTS.md` (hard rules and conventions), `PLAN.md` Phase 0 (scope), `RESOURCES.md` (approved/forbidden libraries). All four are at the repo root.

**Goal (PLAN.md "Done when"):** a staff member can sign in and see an empty dashboard; CI is green.

## Global Constraints

- TypeScript strict everywhere, Node 22, ESM (`"type": "module"`) in every package. pnpm 10 workspaces + Turborepo 2.
- Use the latest stable version of each library from the npm registry at install time and pin exact versions (no `^`). Auth: `next-auth@5` (tag `beta`, currently `5.0.0-beta.32`) — the v5 API, since v4 lacks App Router-native `auth()`.
- Package names: `@leadgen/web`, `@leadgen/worker`, `@leadgen/db`, `@leadgen/core`, `@leadgen/integrations`, `@leadgen/prompts`, `@leadgen/ui`.
- `packages/core` is pure: no I/O, no DB, no network, no env reads. Unit tests sit next to the code (`*.test.ts`), run by Vitest.
- **Local only:** every listening service binds `127.0.0.1` (Next.js `-H 127.0.0.1`, compose ports `"127.0.0.1:HOST:CONTAINER"`). No tunnels, no public webhooks, no cloud hosting.
- Files the app writes live under `./data/` (`data/logs`, `data/screenshots`, `data/exports`, `data/backups`), which is git-ignored.
- No secrets in code. Every env var the code reads is listed in `.env.example` with a comment. Never log API keys, tokens, passwords or email bodies.
- No hard-coded UI strings: every user-visible string in `apps/web` comes from `apps/web/messages/en.json` via `next-intl`.
- Tests never hit real external APIs (MSW for HTTP) and never send email. DB tests use `DATABASE_URL_TEST` (local default `postgres://leadgen:leadgen@127.0.0.1:5432/leadgen_test`); Redis tests use `REDIS_URL` (default `redis://127.0.0.1:6379`).
- Seed data uses fake businesses only (no real company names, emails or phones), and covers both **IN** and **US**.
- Money/date/phone formatting is locale-aware: INR with lakh/crore grouping (`en-IN`), USD (`en-US`); phones stored as E.164 (`libphonenumber-js`).
- Conventional commit messages (`feat(db): ...`). Every commit message ends with:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01Sm6zYAzKVUpiBSKLtvQjpe
  ```
- Before reporting done: `pnpm lint && pnpm typecheck && pnpm test` pass from the repo root.
- Out of scope for Phase 0 (do not build): Places/Brave clients, need rules, scoring, compliance gate, sending, stage machine, exports.

---

### Task 1: Monorepo scaffold and tooling

Create the workspace skeleton so every later task has somewhere to live.

- Root: `package.json` (private, `packageManager: pnpm@10.28.0`, engines node >=22), `pnpm-workspace.yaml` (`apps/*`, `packages/*`), `turbo.json` with tasks `build`, `dev` (persistent, no cache), `lint`, `typecheck`, `test`, `test:e2e`; `tsconfig.base.json` (strict, `moduleResolution: bundler`, `target: ES2023`, `noUncheckedIndexedAccess: true`).
- Root scripts: `build`, `dev`, `lint`, `typecheck`, `test`, `test:e2e`, `format` (prettier write), `format:check`, all via `turbo run` except prettier.
- ESLint 9+ flat config at root (`eslint.config.js`, typescript-eslint recommended + prettier compat) and Prettier config (`.prettierrc`: singleQuote true, semi true, printWidth 100, trailingComma all) with `.prettierignore`.
- Vitest at root as a dev dependency; each package has its own `vitest.config.ts` and `test` script (`vitest run --passWithNoTests`).
- Create packages `packages/{core,integrations,prompts,ui}` each with `package.json`, `tsconfig.json`, `src/index.ts` (empty export is fine), `lint`, `typecheck` (`tsc --noEmit`) and `test` scripts. Packages export TypeScript source directly (`"exports": {".": "./src/index.ts"}`); no build step for internal packages.
- Do NOT create `apps/web`, `apps/worker` or `packages/db` yet (later tasks), but `pnpm-workspace.yaml` already includes their globs.
- `.gitignore`: `node_modules`, `.turbo`, `.next`, `dist`, `coverage`, `data/`, `.env`, `.env.local`, `.env.*.local`, `playwright-report`, `test-results`, `*.tsbuildinfo`. Keep `.superpowers/` ignored too.
- `.env.example` with a header comment and a placeholder section per later task (start with `NODE_ENV`, `LOG_LEVEL=info`, `DATA_DIR=./data`).
- `.nvmrc` with `22`.
- One trivial passing test in `packages/core` (`src/index.test.ts`) proving Vitest runs.

**Acceptance:** `pnpm install && pnpm lint && pnpm typecheck && pnpm test && pnpm format:check` all succeed from the root.

### Task 2: Locale formatting helpers in `packages/core`

Pure helpers for i18n formatting (PLAN Phase 0 i18n item, ARCHITECTURE §12), test-first.

File `packages/core/src/format/index.ts` (re-exported from `src/index.ts`), tests in `packages/core/src/format/format.test.ts`.

- `type Market = 'IN' | 'US'` and `type CurrencyCode = 'INR' | 'USD'`.
- `localeFor(country: string): string` → `'en-IN'` for `IN`, `'en-US'` for `US`, `'en'` otherwise.
- `formatMoney(amount: number, currency: CurrencyCode, opts?: { compact?: boolean }): string` — INR via `en-IN` (e.g. `1234567` → `₹12,34,567`), USD via `en-US` (`1234567` → `$1,234,567`). No decimals for whole numbers; two decimals otherwise. `compact: true` for INR uses lakh/crore words: `250000` → `₹2.5 lakh`, `12000000` → `₹1.2 crore`, below 1 lakh falls back to normal formatting; for USD uses `Intl` compact notation (`$1.2M`).
- `formatDate(date: Date, country: string, timeZone: string): string` — medium date in that locale and zone (e.g. IN `12 Dec 2026`, US `Dec 12, 2026`).
- `toE164(raw: string, defaultCountry: 'IN' | 'US' | string): string | null` using `libphonenumber-js` (add it as a dependency of core; it is pure). Invalid → `null`.
- `formatPhone(e164: string): string` → international format (`+91 98765 43210`, `+1 512 555 0100` style as libphonenumber produces).
- Tests cover both markets for every function, the lakh/crore boundaries (99,999 / 1,00,000 / 99,99,999 / 1,00,00,000), and invalid phones.

### Task 3: Database schema and first migration (`packages/db`)

Drizzle ORM schema for every core table in ARCHITECTURE §6, with the language columns from §12 in the first migration.

- Package `@leadgen/db`: `src/schema.ts` (all tables + pgEnums), `src/client.ts` (`createDb(url)` returning a Drizzle `node-postgres` client and its pool; reads nothing from env itself), `src/index.ts` re-exporting both, `drizzle.config.ts` reading `DATABASE_URL`, migrations in `packages/db/migrations/` generated with `drizzle-kit generate`, script `db:migrate` (a small `src/migrate.ts` using `drizzle-orm/node-postgres/migrator`, reading `DATABASE_URL`). Root scripts `db:generate`, `db:migrate`, `db:seed` proxy to the package.
- Tables exactly as ARCHITECTURE §6: `campaign, company, contact, lead, audit, need_signal, draft, message, country_policy, suppression, activity, score_event, api_usage, export_log, user` (table name `app_user` for `user`, since `user` is reserved in Postgres). Use uuid primary keys (`defaultRandom()`) except `country_policy` (PK `country`). `created_at`/timestamps `timestamptz` default now. Enums as pgEnums with the exact values in §6. Arrays as Postgres arrays; `jsonb` where §6 says jsonb.
- `company.place_id` unique nullable; the only Places-sourced columns allowed are those in §6 (`name`, `phone_e164`, `address_text` with their `*_source` enum columns `field_source` = `website|manual|places`). Add a SQL comment noting places-sourced fields are refreshed, never exported.
- Language readiness: `company.site_language` (nullable), `draft.language` default `'en'`, `draft.source_draft_id` (nullable self-FK), `message.language`, `message.detected_language`, `message.translation_en` (nullable).
- Extra columns allowed beyond §6: `company.city_tier smallint null` (India tier tagging, PLAN Phase 1), `draft.provider text` (AGENTS: record provider), `message.prompt_version text null`. Nothing else.
- `suppression` is append-only: add a Postgres trigger in the migration (a custom SQL migration after the generated one, via `drizzle-kit generate --custom`) that raises an exception on `UPDATE` or `DELETE` of `suppression` rows (AGENTS hard rule 4).
- Enable `pg_trgm` extension in the migration (needed later for dedupe) and add a trigram GIN index on `company.name`.
- Foreign keys with sensible `on delete` (lead → company cascade; activity/score_event/need_signal/draft/message → lead cascade; contact → company cascade).
- Integration test `src/schema.test.ts` (runs against `DATABASE_URL_TEST`, resets the schema by dropping and recreating `public` and `drizzle` schemas, then runs migrations): asserts all 15 tables exist, `pg_trgm` is installed, inserting a suppression row works, and both `UPDATE` and `DELETE` on it throw.

### Task 4: Seed script and country policy rows

`packages/db/src/seed.ts` (run with `pnpm db:seed`, reads `DATABASE_URL`), idempotent (safe to run twice: upserts or truncates seed-owned rows; never touches `suppression` beyond inserting if missing).

- `app_user`: one admin from env `ADMIN_EMAIL` (default `admin@example.com`) with role `admin`.
- `country_policy`: rows for `IN` and `US` with tier `primary`, values from ARCHITECTURE §9 (IN: send days Mon–Sat `[1,2,3,4,5,6]`, window `10:00-18:00`, `phone_outreach = 'manual_only'`, `requires_consent = false`, footer key `footer_in_en`; US: Mon–Fri `[1,2,3,4,5]`, `09:00-17:00`, footer key `footer_us_en`), `daily_cap` 30 (warm-up). **`email_allowed = false` and `reviewed_by`/`reviewed_at` NULL** — these rows are drafts awaiting the legal review (PLAN Phase 0 compliance item); `legal_basis_note` says so. A secondary placeholder row for `GB` with tier `secondary`, `email_allowed = false`, `allow_sole_traders = false`.
- Two campaigns (one IN: "Dental clinics in Ahmedabad", one US: "Plumbers in Austin, TX") and ~10 fake companies per market (obviously fake names like "Sample Dental Care 01", `example.com`-style domains (`*.example`), `+91 98xxx` / `+1 512-555-01xx` numbers), all `*_source = 'manual'`, `source = 'manual'`, correct `country`, `timezone` (`Asia/Kolkata`, `America/Chicago`), `currency` (`INR`, `USD`), city tier on India rows. One `lead` per company in stage `new`.
- Integration test: run seed twice against `DATABASE_URL_TEST` (after migrating), assert row counts are stable, both markets present, IN/US policy rows have `email_allowed = false` and null `reviewed_at`.

### Task 5: Logging and the worker app (`apps/worker`)

- `packages/integrations/src/logger.ts`: `createLogger(name: string, opts?: { dir?: string; level?: string })` returning a pino logger that writes JSON to `<DATA_DIR>/logs/<name>.log` (creating the dir) and pretty output to stdout in development. Redact paths: `*.apiKey`, `*.token`, `*.password`, `*.authorization`, `*.body_text`, `*.body`, `headers.authorization`. Unit test that a redacted field never appears in the output (log to a temp dir).
- `packages/integrations/src/queues.ts`: `QUEUE_NAMES` const array exactly matching AGENTS layout: `discover, dedupe, enrich, audit, analyze-needs, score, draft, send, ingest-reply, classify-reply, follow-up`, plus `system` (heartbeat/maintenance). `type QueueName`. `createRedisConnection(url)` (ioredis with `maxRetriesPerRequest: null` as BullMQ requires) and `getQueue(name, connection)`.
- `apps/worker`: `src/main.ts` starts one BullMQ `Worker` on the `system` queue only (other queues get processors in later phases); registers a repeatable `heartbeat` job every 60s that writes `{ at }` to Redis key `leadgen:worker:heartbeat` and logs at debug; graceful shutdown on SIGINT/SIGTERM closes workers and connections. Reads `REDIS_URL`, `DATABASE_URL`, `LOG_LEVEL`, `DATA_DIR`. Scripts: `dev` (`tsx watch src/main.ts`), `start` (`tsx src/main.ts`), `lint`, `typecheck`, `test`.
- Processor logic in `src/processors/system.ts` as an exported function taking its dependencies (redis client, logger, clock) so it is unit-testable; test it with a real Redis at `REDIS_URL` (or an in-memory fake object if you prefer — either is acceptable) asserting the heartbeat key is written.
- Add the env vars to `.env.example`.

### Task 6: Dashboard app with sign-in (`apps/web`)

Next.js (App Router, latest stable 16.x) + Tailwind 4 + next-intl + Auth.js v5 credentials.

- `apps/web` scripts: `dev` = `next dev -H 127.0.0.1 -p 3000`, `build`, `start` = `next start -H 127.0.0.1 -p 3000`, `lint`, `typecheck`, `test`.
- next-intl without locale routing (single locale `en`): `src/i18n/request.ts` loads `messages/en.json`. Every visible string goes through `useTranslations`/`getTranslations`.
- Auth.js v5 Credentials provider: sign-in with `ADMIN_EMAIL` + password checked against `ADMIN_PASSWORD_HASH` (bcrypt hash via `bcryptjs`; constant-time compare via bcrypt). JWT session strategy; session carries `role: 'admin'`. `AUTH_SECRET` from env. Add `scripts/hash-password.ts` (`pnpm --filter @leadgen/web hash-password`) that prints a bcrypt hash for a password read from stdin (never from argv). Put the credential check in a pure function `verifyAdminCredentials(input, env)` in `src/lib/auth-credentials.ts` with unit tests (right password, wrong password, wrong email, missing hash → reject).
- Route protection: Next.js middleware/proxy redirects unauthenticated requests to `/sign-in` for everything except `/sign-in`, `/api/auth/*` and static assets.
- Pages: `/sign-in` (email + password form, error message on failure), `/` Overview — the empty dashboard: app shell with left nav (Overview, Leads, Campaigns, Approvals, Inbox, Analytics, Compliance, System health) and an empty-state card ("No leads yet…"); nav items other than Overview and System health render a simple "Coming in a later phase" placeholder page each. A sign-out button in the header.
- Roles `admin | reviewer | sales | viewer` exported as a TS type from `@leadgen/db` schema enum and used in the session type.
- Minimal shadcn-style primitives (Button, Card, Input, Label) placed in `packages/ui` and consumed by web (Tailwind 4 `@source` must include `packages/ui`).
- Add `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `AUTH_TRUST_HOST=true` to `.env.example` (with instructions for generating the hash).
- `pnpm --filter @leadgen/web build` must succeed.

### Task 7: System health page and Bull Board

- `/system` page (server component, protected) showing four cards: **Queues** (waiting/active/failed/delayed counts per queue in `QUEUE_NAMES`, from BullMQ), **API usage today** (sum of `units` and `cost_usd` per provider from `api_usage` since local midnight; "No API calls yet" empty state), **Mailbox** ("Not configured" until Phase 4), **Last backup** (read from `<DATA_DIR>/backups/last-backup.json` written by Task 8: `{ at, file, bytes }`; "No backup yet" if missing; warn styling if older than 36 hours), plus **Worker heartbeat** (from Redis key `leadgen:worker:heartbeat`; stale if older than 3 minutes).
- Data gathering in `src/server/system-health.ts` as a function with injected dependencies (db, queue factory, redis, fs reader, clock) returning a typed `SystemHealth` object; unit tests with fakes cover empty state, stale backup and stale heartbeat.
- Bull Board (`@bull-board/api` + a Hono or Express-free adapter that works in a Next.js route handler — if no adapter works cleanly inside Next.js, serve Bull Board from the worker process on `127.0.0.1:3001` with basic auth from `ADMIN_EMAIL`/`ADMIN_PASSWORD_HASH`, and link to it from the System health page). Record which option you chose in the report.
- Strings in `messages/en.json`.

### Task 8: Encrypted backup and restore scripts

- `scripts/backup.sh`: `pg_dump --format=custom` of `DATABASE_URL`, piped through `openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE` into `${BACKUP_DIR:-./data/backups}/leadgen-YYYYmmdd-HHMMSS.dump.enc`; writes `last-backup.json` (`{ "at": ISO8601, "file": name, "bytes": n }`) atomically (temp file + mv); deletes `leadgen-*.dump.enc` older than `BACKUP_RETENTION_DAYS` (default 30). Fails loudly (non-zero exit, no partial file left behind) if `BACKUP_PASSPHRASE` is unset or pg_dump fails. `set -euo pipefail`; `umask 077`.
- `scripts/restore.sh <file>`: decrypts and `pg_restore --clean --if-exists --no-owner` into `DATABASE_URL`; refuses to run without an explicit `--yes` flag (prints what it will overwrite).
- Root scripts `backup` and `restore`. Docs `docs/runbooks/backups.md`: nightly scheduling with cron (Linux/WSL2) and launchd (macOS) examples, external drive usage, monthly restore drill.
- Test `scripts/backup.test.sh` (or a Vitest test that shells out) against `DATABASE_URL_TEST`: backup produces an encrypted file that is not a valid pg_dump without decryption, restore round-trips a sentinel row, retention deletes a fake 31-day-old file and keeps a 1-day-old one, missing passphrase exits non-zero. Wire it into `pnpm test` (root) or a `test:scripts` script that CI runs.
- Env vars `BACKUP_DIR`, `BACKUP_PASSPHRASE`, `BACKUP_RETENTION_DAYS` in `.env.example`.

### Task 9: Docker Compose and one-command start/stop

- `docker-compose.yml`: services `postgres` (postgres:16-alpine, volume `pgdata`, healthcheck), `redis` (redis:7-alpine, volume, healthcheck), `migrate` (one-shot: runs `pnpm db:migrate`, depends on healthy postgres), `web`, `worker` (depend on migrate completing and healthy redis). All published ports bind `127.0.0.1` (`127.0.0.1:5432`, `127.0.0.1:6379`, `127.0.0.1:3000`). `./data` bind-mounted into web and worker. `env_file: .env.local` (required: false) plus defaults for service hostnames.
- `Dockerfile` (multi-stage, node:22-slim, corepack pnpm, `pnpm install --frozen-lockfile`, builds web; worker runs via tsx). Inside containers Next.js must listen on `0.0.0.0` (it is only reachable through the `127.0.0.1` host binding) — use a separate script `start:container`.
- Root scripts: `start` = `docker compose up -d --build` then wait for web health and print `http://127.0.0.1:3000`; `stop` = `docker compose down` (no `-v`; data volumes are kept). Put the logic in `scripts/start.sh` / `scripts/stop.sh`. `pnpm dev` keeps running web + worker on the host against compose postgres/redis (`scripts/dev-deps.sh` brings up only postgres + redis).
- `apps/web` route `GET /api/health` (unauthenticated, returns `{ ok: true }` only — no data) used by the compose healthcheck and `start.sh`; middleware must allow it.
- `.dockerignore`.
- Verify: `docker compose config` validates; `docker compose up -d --build` brings everything up and `curl http://127.0.0.1:3000/api/health` returns ok (Docker needs `sudo` in this environment), then `docker compose down`. Report the result.

### Task 10: CI and end-to-end sign-in test

- Playwright Test in `apps/web/e2e/` with `playwright.config.ts` (webServer: `pnpm build && pnpm start`, baseURL `http://127.0.0.1:3000`). Test `sign-in.spec.ts`: unauthenticated `/` redirects to `/sign-in`; wrong password shows the error; correct credentials land on the empty Overview showing the empty-state text; System health page loads; sign-out returns to sign-in. Test env provides `ADMIN_EMAIL`, a known `ADMIN_PASSWORD_HASH`, `AUTH_SECRET`, `DATABASE_URL`, `REDIS_URL`.
- MSW: add `msw` to `packages/integrations` dev deps with a shared `src/testing/msw.ts` (`setupServer` with `onUnhandledRequest: 'error'`) and a Vitest setup file that starts/stops it, so any unmocked outbound HTTP in integrations tests fails. Include one test proving an unmocked request errors.
- `.github/workflows/ci.yml`: on push and pull_request; ubuntu-latest; services postgres:16 and redis:7; steps: checkout, pnpm/action-setup, setup-node 22 with pnpm cache, `pnpm install --frozen-lockfile`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm db:migrate` (against the test DB), `pnpm test`, `pnpm build`, install Playwright chromium, `pnpm test:e2e`. Env `DATABASE_URL_TEST`, `DATABASE_URL`, `REDIS_URL`, auth test values. No secrets needed; no live API calls.
- Verify the workflow YAML parses (e.g. `npx yaml-lint` or a node one-liner) and run every step locally against local Postgres/Redis.

### Task 11: Compliance groundwork and runbooks (docs)

Documentation deliverables for the Phase 0 items that are human/admin actions, plus the README.

- `README.md`: what the tool is (one paragraph), prerequisites, first-run steps (`cp .env.example .env.local`, hash password, `pnpm start`), dev workflow, command list (match AGENTS.md "Commands"), where data lives, links to the docs below.
- `docs/runbooks/google-cloud-setup.md`: create project, enable Places API (New) and PageSpeed Insights API only, create an API key restricted to those two APIs (and to our IP if static), set per-API daily quota caps that keep usage inside the free monthly limits (state the method: Quotas page per method; leave the exact numbers as a table to fill with today's free-tier figures, and tell the reader to confirm current free usage caps on Google's pricing page), budget + alert at a small amount, where the key goes (`GOOGLE_MAPS_API_KEY` in `.env.local`). Explicitly: do not enable Custom Search JSON API.
- `docs/compliance/privacy-notice.md`: draft privacy notice text for prospects (who we are, what data — business name, published email, website findings, source URL — why, retention 12 months for unconverted leads, rights and how to opt out/delete, India grievance contact placeholder, US/CCPA section). Marked DRAFT pending counsel review; to be hosted on the company website (ARCHITECTURE §9), with its URL going into `country_policy.privacy_notice_url`.
- `docs/compliance/legal-review-checklist.md`: questions for counsel in India and the US covering Maps Platform terms, DPDP Act + Rules, TRAI TCCCPR, CAN-SPAM, TCPA, CCPA; the country_policy rows to sign off (and the SQL/admin step that sets `email_allowed`, `reviewed_by`, `reviewed_at` after sign-off).
- `docs/compliance/company-details.md`: placeholders for company legal name, postal address for footers, grievance officer name/email for India, privacy notice URL, sending domain — with the matching `.env.example` keys (`COMPANY_LEGAL_NAME`, `COMPANY_POSTAL_ADDRESS`, `GRIEVANCE_CONTACT_EMAIL`, `PRIVACY_NOTICE_URL`) added to `.env.example`.
- `docs/compliance/lia-uk-eu.md`: a Legitimate Interest Assessment template (purpose, necessity, balancing tests) marked "for later, before UK/EU rows are enabled".
- Do not invent legal conclusions; phrase as questions/placeholders where facts are unknown.
