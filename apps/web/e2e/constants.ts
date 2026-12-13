import { fileURLToPath } from 'node:url';
import { TEST_COMPANY_ENV } from '@leadgen/db/testing';

// Fixed credentials for the e2e run only. The hash is bcrypt of E2E_PASSWORD (cost 12); it protects
// nothing real: the e2e server is local, throwaway, and these values are public in the repo.
export const E2E_EMAIL = 'e2e-admin@example.com';
export const E2E_PASSWORD = 'e2e-test-password';
export const E2E_PASSWORD_HASH = '$2b$12$Nt/LbLnBWQJuMPOMM4QRgOMpHdn.V79qEVIHkPa1FSmbaG/fVtBmy';
export const E2E_AUTH_SECRET = 'e2e-only-secret-not-for-real-use-0123456789abcdef';

// Optional isolation knobs (see .env.example, "Test isolation"), so several worktrees can run
// e2e at once against one Postgres and Redis: E2E_PORT for the web server, TEST_DB_SUFFIX for
// the database name, TEST_REDIS_DB for the Redis database.
const port = process.env.E2E_PORT ?? '3000';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error(`E2E_PORT must be a port number, got "${port}"`);
}
export const E2E_PORT = Number(port);
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

const suffix = process.env.TEST_DB_SUFFIX ?? '';
if (!/^(_[a-z0-9]+)?$/.test(suffix)) {
  throw new Error(`TEST_DB_SUFFIX must be empty or _<lower-case letters and digits>: "${suffix}"`);
}

const redisDb = process.env.TEST_REDIS_DB ?? '15';
if (!/^\d+$/.test(redisDb) || Number(redisDb) > 15) {
  throw new Error(`TEST_REDIS_DB must be a Redis database index from 0 to 15, got "${redisDb}"`);
}
// The e2e server uses its own Redis database (15 unless TEST_REDIS_DB says otherwise), so its
// queues never mix with the ones you use for real work.
const e2eRedis = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
e2eRedis.pathname = `/${redisDb}`;
export const E2E_REDIS_URL = e2eRedis.toString();

// The e2e server gets its own database on the DATABASE_URL server (created, migrated and given
// the e2e admin app_user by global-setup.ts), so the e2e admin row never lands in the database
// you use for real work.
const e2eDb = new URL(
  process.env.DATABASE_URL ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen',
);
e2eDb.pathname = `/leadgen_e2e${suffix}`;
export const E2E_DATABASE_URL = e2eDb.toString();

// DATA_DIR for the e2e server and worker: fake outbox, fake inbox, fake calendar, exports,
// screenshots and logs. Emptied by global-setup.ts on every run (git-ignored).
export const E2E_DATA_DIR = fileURLToPath(new URL('../.e2e-data', import.meta.url));

// Env for the e2e web server and for `drainWorker()`: every provider fake (tests never call a
// real API or send real mail), no send jitter, and the e2e database, Redis and data dir.
export const E2E_ENV: Record<string, string> = {
  PLACES_PROVIDER: 'fake',
  SEARCH_PROVIDER: 'fake',
  GEMINI_GROUNDING: 'off',
  SITE_FETCH_MODE: 'fake',
  PERF_PROVIDER: 'fake',
  LLM_PROVIDER: 'fake',
  MAILER: 'fake',
  CALENDAR_PROVIDER: 'fake',
  NOTIFIER: 'none',
  GSHEETS_ENABLED: 'false',
  SEND_JITTER_MAX_MS: '0',
  DATA_DIR: E2E_DATA_DIR,
  REDIS_URL: E2E_REDIS_URL,
  DATABASE_URL: E2E_DATABASE_URL,
  DASHBOARD_URL: E2E_BASE_URL,
  MEETING_LINK_URL: 'https://calendar.example/book',
  ...TEST_COMPANY_ENV,
};
