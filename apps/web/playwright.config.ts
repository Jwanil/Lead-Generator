import { defineConfig, devices } from '@playwright/test';
import {
  E2E_AUTH_SECRET,
  E2E_BASE_URL,
  E2E_DATABASE_URL,
  E2E_EMAIL,
  E2E_PASSWORD_HASH,
  E2E_PORT,
  E2E_REDIS_URL,
} from './e2e/constants';

// Optional: run against an existing Chrome/Chromium instead of Playwright's bundled one
// (e.g. PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome). Unset in CI.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;

export default defineConfig({
  testDir: './e2e',
  // Creates and migrates the e2e database and its admin app_user.
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // No retries: they would mask intermittent auth races. A flaky test is a failure.
  retries: 0,
  failOnFlakyTests: true,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: E2E_BASE_URL,
    trace: 'retain-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // Same as `pnpm start`, but on E2E_PORT (default 3000).
    command: `pnpm build && pnpm exec next start -H 127.0.0.1 -p ${E2E_PORT}`,
    url: `${E2E_BASE_URL}/sign-in`,
    // Never silently reuse a server that may carry different env or stale code in CI.
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      NODE_ENV: 'production',
      ADMIN_EMAIL: E2E_EMAIL,
      ADMIN_PASSWORD_HASH: E2E_PASSWORD_HASH,
      AUTH_SECRET: E2E_AUTH_SECRET,
      AUTH_TRUST_HOST: 'true',
      AUTH_URL: E2E_BASE_URL,
      DATABASE_URL: E2E_DATABASE_URL,
      REDIS_URL: E2E_REDIS_URL,
    },
  },
});
