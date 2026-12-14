import { execFileSync } from 'node:child_process';
import { E2E_ENV } from '../constants';

/**
 * Runs the worker until every queue is idle (`pnpm --filter @leadgen/worker drain`) against
 * the e2e database, Redis and data dir. Throws when the drain times out or fails.
 */
export function drainWorker(o: { timeoutMs?: number } = {}): void {
  execFileSync('pnpm', ['--filter', '@leadgen/worker', 'drain'], {
    env: {
      ...process.env,
      ...E2E_ENV,
      ...(o.timeoutMs ? { DRAIN_TIMEOUT_MS: String(o.timeoutMs) } : {}),
    },
    stdio: 'pipe',
  });
}
