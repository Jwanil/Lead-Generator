import { sql } from 'drizzle-orm';
import { createDb, type Db } from './client';
import { ensureDatabase, runMigrations } from './migrations';

/**
 * TEST_DB_SUFFIX (optional, e.g. `_w3`) is appended to every test database name, so several
 * worktrees can run their tests against one Postgres server without resetting each other's
 * data: leadgen_test becomes leadgen_test_w3. Empty, or `_` and lower-case letters and digits.
 */
export function testDbSuffix(env: NodeJS.ProcessEnv = process.env): string {
  const suffix = env.TEST_DB_SUFFIX ?? '';
  if (!/^(_[a-z0-9]+)?$/.test(suffix)) {
    throw new Error(
      `TEST_DB_SUFFIX must be empty or "_" followed by lower-case letters and digits, got "${suffix}"`,
    );
  }
  return suffix;
}

/** A test database name with TEST_DB_SUFFIX applied: testDbName('leadgen_test') -> 'leadgen_test_w3'. */
export function testDbName(base: string, env: NodeJS.ProcessEnv = process.env): string {
  return `${base}${testDbSuffix(env)}`;
}

const serverUrl =
  process.env.DATABASE_URL_TEST ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen_test';

/**
 * The server of DATABASE_URL_TEST with database `name` + TEST_DB_SUFFIX. Each package that
 * uses Postgres in tests has its own database: leadgen_test (db), leadgen_worker_test
 * (worker), leadgen_web_test (web).
 */
export function testDatabaseUrlFor(name: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!/_test$/.test(name)) throw new Error(`Test database name must end in _test: "${name}"`);
  const url = new URL(env.DATABASE_URL_TEST ?? serverUrl);
  url.pathname = `/${testDbName(name, env)}`;
  return url.toString();
}

/** leadgen_test (with TEST_DB_SUFFIX) on the DATABASE_URL_TEST server. */
export const testDatabaseUrl = testDatabaseUrlFor('leadgen_test');

/**
 * Test helpers drop schemas. Refuse anything but a test database: the name must end in `_test`,
 * optionally followed by a TEST_DB_SUFFIX (`leadgen_test`, `leadgen_test_w3`).
 */
export function assertTestDatabase(url: string): void {
  const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!/_test(_[a-z0-9]+)?$/.test(dbName)) {
    throw new Error(
      `Refusing to run: database "${dbName}" does not end in _test (or _test_<suffix>)`,
    );
  }
}

/** Drop everything in the test database and apply all migrations. */
export async function resetAndMigrate(db: Db): Promise<void> {
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  await runMigrations(db);
}

/** A client for test database `name` (default leadgen_test; TEST_DB_SUFFIX applied). */
export function createTestDb(name = 'leadgen_test') {
  const url = testDatabaseUrlFor(name);
  assertTestDatabase(url);
  return createDb(url);
}

/**
 * For Vitest globalSetup: create test database `name` when missing and apply migrations.
 * Test files then call resetData(db) from @leadgen/db/testing in beforeEach.
 */
export async function setupTestDatabase(name = 'leadgen_test'): Promise<void> {
  const url = testDatabaseUrlFor(name);
  assertTestDatabase(url);
  if (await ensureDatabase(url))
    console.log(`created test database ${new URL(url).pathname.slice(1)}`);
  const { db, pool } = createDb(url);
  try {
    await runMigrations(db);
  } finally {
    await pool.end();
  }
}

/** REDIS_URL (or the local default) with TEST_REDIS_DB (an integer 0–15) as its database index, when set. */
export function testRedisUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = new URL(env.REDIS_URL || 'redis://127.0.0.1:6379');
  const db = env.TEST_REDIS_DB;
  if (db !== undefined && db !== '') {
    if (!/^\d+$/.test(db) || Number(db) > 15) {
      throw new Error(`TEST_REDIS_DB must be a Redis database index from 0 to 15, got "${db}"`);
    }
    url.pathname = `/${Number(db)}`;
  }
  return url.toString();
}
