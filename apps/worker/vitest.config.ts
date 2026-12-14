import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Creates and migrates leadgen_worker_test (+ TEST_DB_SUFFIX).
    globalSetup: ['./src/test-global-setup.ts'],
    // Processor tests share one database, so test files must not run in parallel.
    fileParallelism: false,
  },
});
