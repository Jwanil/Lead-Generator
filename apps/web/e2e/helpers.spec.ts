import { expect, test } from '@playwright/test';
import { enqueueJob, resetE2eState } from './helpers';

test.beforeAll(resetE2eState);

// Guards against the integrations package becoming unloadable under Playwright's loader
// (e.g. JSON imports without import attributes).
test('enqueueJob loads the integrations package and adds a job without throwing', async () => {
  await expect(
    enqueueJob('system', 'heartbeat', {}, { jobId: 'e2e-smoke', delay: 3_600_000 }),
  ).resolves.toBeUndefined();
});
