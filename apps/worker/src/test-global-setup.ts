import { setupTestDatabase } from '@leadgen/db/testing';

// Vitest globalSetup: create (when missing) and migrate leadgen_worker_test (+ TEST_DB_SUFFIX).
export default async function setup(): Promise<void> {
  await setupTestDatabase('leadgen_worker_test');
}
