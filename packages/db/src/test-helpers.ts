import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb, type Db } from './client';

export const testDatabaseUrl =
  process.env.DATABASE_URL_TEST ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen_test';

/** Test helpers drop schemas. Refuse anything but a *_test database. */
export function assertTestDatabase(url: string): void {
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run: database "${dbName}" does not end in _test`);
  }
}

/** Drop everything in the test database and apply all migrations. */
export async function resetAndMigrate(db: Db): Promise<void> {
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) });
}

export function createTestDb() {
  assertTestDatabase(testDatabaseUrl);
  return createDb(testDatabaseUrl);
}
