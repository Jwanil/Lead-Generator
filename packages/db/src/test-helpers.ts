import { sql } from 'drizzle-orm';
import { createDb, type Db } from './client';
import { runMigrations } from './migrations';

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

/** DATABASE_URL_TEST with TEST_DB_SUFFIX appended to its database name. */
export const testDatabaseUrl = (() => {
  const url = new URL(serverUrl);
  url.pathname = `/${testDbName(decodeURIComponent(url.pathname.replace(/^\//, '')))}`;
  return url.toString();
})();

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

export function createTestDb() {
  assertTestDatabase(testDatabaseUrl);
  return createDb(testDatabaseUrl);
}
