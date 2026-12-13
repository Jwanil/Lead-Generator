import { createDb } from '@leadgen/db';
import { E2E_DATABASE_URL } from '../constants';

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
