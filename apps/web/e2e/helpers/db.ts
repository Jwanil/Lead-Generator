import { mkdir, rm } from 'node:fs/promises';
import { Redis } from 'ioredis';
import { createDb, findUserByEmail, seedReference } from '@leadgen/db';
import { resetData, reviewPolicies } from '@leadgen/db/testing';
import { E2E_DATA_DIR, E2E_DATABASE_URL, E2E_EMAIL, E2E_ENV, E2E_REDIS_URL } from '../constants';

let client: ReturnType<typeof createDb> | undefined;

/**
 * The e2e database, for arranging rows (with @leadgen/db/testing factories) and asserting
 * results. One pool per test worker; end it in afterAll with closeE2eDb().
 */
export function e2eDb() {
  return (client ??= createDb(E2E_DATABASE_URL)).db;
}

export async function closeE2eDb(): Promise<void> {
  await client?.pool.end();
  client = undefined;
}

/**
 * Puts the shared e2e state back to the globalSetup baseline so a spec does not depend on
 * what ran before it: every table emptied (suppression rows survive, they are append-only),
 * reference rows and the e2e admin re-seeded, IN/US policies reviewed open all day, Redis
 * and the data dir emptied. Call it in a spec's beforeAll, before arranging its own rows.
 */
export async function resetE2eState(): Promise<void> {
  const db = e2eDb();
  await resetData(db);
  await seedReference(db, { ...E2E_ENV, ADMIN_EMAIL: E2E_EMAIL });
  const admin = await findUserByEmail(db, E2E_EMAIL);
  if (!admin) throw new Error('seedReference did not create the e2e admin');
  await reviewPolicies(db, admin.id, { allDays: true });

  const redis = new Redis(E2E_REDIS_URL, { maxRetriesPerRequest: 1 });
  try {
    await redis.flushdb();
  } finally {
    redis.disconnect();
  }
  await rm(E2E_DATA_DIR, { recursive: true, force: true });
  await mkdir(E2E_DATA_DIR, { recursive: true });
}
