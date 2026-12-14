import { mkdir, rm } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { createDb, findUserByEmail, seedReference } from '@leadgen/db';
import { ensureDatabase, runMigrations } from '@leadgen/db/migrations';
import { reviewPolicies } from '@leadgen/db/testing';
import { E2E_DATA_DIR, E2E_DATABASE_URL, E2E_EMAIL, E2E_ENV, E2E_REDIS_URL } from './constants';

// Every run starts from nothing: a fresh leadgen_e2e schema (throwaway database), reference
// rows with the e2e admin, reviewed IN and US policies open all day every day, an empty Redis
// database and an empty data dir.
export default async function globalSetup(): Promise<void> {
  if (!new URL(E2E_DATABASE_URL).pathname.startsWith('/leadgen_e2e')) {
    throw new Error('refusing to reset a database that is not leadgen_e2e');
  }
  await ensureDatabase(E2E_DATABASE_URL);
  const { db, pool } = createDb(E2E_DATABASE_URL);
  try {
    await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
    await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
    await db.execute(sql`CREATE SCHEMA public`);
    await runMigrations(db);
    await seedReference(db, { ...E2E_ENV, ADMIN_EMAIL: E2E_EMAIL });
    const admin = await findUserByEmail(db, E2E_EMAIL);
    if (!admin) throw new Error('seedReference did not create the e2e admin');
    await reviewPolicies(db, admin.id, { allDays: true });
  } finally {
    await pool.end();
  }

  const redis = new Redis(E2E_REDIS_URL, { maxRetriesPerRequest: 1 });
  try {
    await redis.flushdb();
  } finally {
    redis.disconnect();
  }

  await rm(E2E_DATA_DIR, { recursive: true, force: true });
  await mkdir(E2E_DATA_DIR, { recursive: true });
}
