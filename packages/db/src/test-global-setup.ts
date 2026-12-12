import { ensureDatabase } from './migrations';
import { assertTestDatabase, testDatabaseUrl } from './test-helpers';

// Vitest globalSetup: create the test database on a fresh machine (only CI used to).
export default async function setup(): Promise<void> {
  assertTestDatabase(testDatabaseUrl);
  if (await ensureDatabase(testDatabaseUrl)) {
    console.log(`created test database ${new URL(testDatabaseUrl).pathname.slice(1)}`);
  }
}
