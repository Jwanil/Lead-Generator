import { setupTestDatabase } from '@leadgen/db/testing';

// Creates leadgen_web_test (TEST_DB_SUFFIX applied) when missing and migrates it.
export default async function globalSetup(): Promise<void> {
  await setupTestDatabase('leadgen_web_test');
}
