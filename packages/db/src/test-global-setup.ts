import { setupTestDatabase } from './test-helpers';

// Vitest globalSetup: create (when missing) and migrate leadgen_test (+ TEST_DB_SUFFIX).
export default async function setup(): Promise<void> {
  await setupTestDatabase('leadgen_test');
}
