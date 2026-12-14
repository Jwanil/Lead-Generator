import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['src/**/*.test.ts'],
    // Creates and migrates leadgen_web_test (+ TEST_DB_SUFFIX).
    globalSetup: ['./src/test-global-setup.ts'],
    // Router tests share one database, so test files must not run in parallel.
    fileParallelism: false,
  },
});
