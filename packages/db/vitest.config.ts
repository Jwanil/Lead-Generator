import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Creates DATABASE_URL_TEST's database if it is missing.
    globalSetup: ['./src/test-global-setup.ts'],
    // DB tests share one database, so test files must not run in parallel.
    fileParallelism: false,
  },
});
