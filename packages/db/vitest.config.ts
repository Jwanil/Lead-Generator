import { defineConfig } from 'vitest/config';

export default defineConfig({
  // DB tests share one database, so test files must not run in parallel.
  test: { include: ['src/**/*.test.ts'], fileParallelism: false },
});
