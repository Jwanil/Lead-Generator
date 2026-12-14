import { existsSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mailbox } from '@leadgen/db';
import { resetData } from '@leadgen/db/testing';
import { FakeLlmProvider } from '@leadgen/integrations/llm';
import { FakeMailer } from '@leadgen/integrations/mail';
import { createMaintenanceProcessor } from './processors/maintenance';
import {
  DEFAULT_TEST_NOW,
  createTestWorkerDeps,
  runJob,
  testRedisUrl,
  type TestWorkerDeps,
} from './testing';

let deps: TestWorkerDeps;

beforeEach(async () => {
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterEach(async () => {
  await deps.close();
});

describe('createTestWorkerDeps', () => {
  it('uses leadgen_worker_test with reference data, every fake and a fixed clock', async () => {
    const [inBox] = await deps.db.select().from(mailbox).where(eq(mailbox.id, 'in'));
    expect(inBox?.unsubscribeAddress).toBe('unsubscribe-in@example.com');
    expect(deps.integrations.llm).toBeInstanceOf(FakeLlmProvider);
    expect(deps.integrations.mailers.get('in')).toBeInstanceOf(FakeMailer);
    expect(deps.now().toISOString()).toBe(new Date(DEFAULT_TEST_NOW).toISOString());
    expect(deps.config).toMatchObject({ sendJitterMaxMs: 0, llmProvider: 'fake' });
    expect(Object.values(deps.config.companyDetails).every(Boolean)).toBe(true);
    expect(existsSync(deps.tmpDir)).toBe(true);
  });

  it('records enqueued jobs, deduped by jobId', async () => {
    await deps.enqueue('enrich', 'company', { companyId: 'c', leadId: 'l' }, { jobId: 'enrich.l' });
    await deps.enqueue('enrich', 'company', { companyId: 'c', leadId: 'l' }, { jobId: 'enrich.l' });
    expect(deps.enqueued).toEqual([
      {
        queue: 'enrich',
        name: 'company',
        data: { companyId: 'c', leadId: 'l' },
        opts: { jobId: 'enrich.l' },
      },
    ]);
  });

  it('moves the usage tracker clock with deps.now', async () => {
    deps.usage.budgets = { brave: { dailyUnits: 1, monthlyUnits: null, monthlyUsd: null } };
    await deps.usage.record({ provider: 'brave', endpoint: 'web', units: 1, costUsd: 0 });
    await expect(deps.usage.assertWithinBudget('brave', 'web')).rejects.toThrow();
    deps.now = () => new Date('2026-12-15T05:30:00Z');
    await deps.usage.assertWithinBudget('brave', 'web');
  });

  it('accepts integration overrides', async () => {
    const llm = new FakeLlmProvider();
    const d = await createTestWorkerDeps({ db: deps.db, integrations: { llm } });
    expect(d.integrations.llm).toBe(llm);
    await d.close();
  });
});

describe('testRedisUrl', () => {
  it('applies TEST_REDIS_DB and validates it as 0-15', () => {
    expect(testRedisUrl({ REDIS_URL: 'redis://127.0.0.1:6379', TEST_REDIS_DB: '7' })).toBe(
      'redis://127.0.0.1:6379/7',
    );
    expect(testRedisUrl({ REDIS_URL: 'redis://127.0.0.1:6379' })).toBe('redis://127.0.0.1:6379');
    expect(() => testRedisUrl({ TEST_REDIS_DB: '16' })).toThrow(/0 to 15/);
    expect(() => testRedisUrl({ TEST_REDIS_DB: 'x' })).toThrow(/0 to 15/);
  });
});

describe('maintenance dispatcher', () => {
  it('routes each job name to its handler and ignores unknown names', async () => {
    const p = createMaintenanceProcessor(deps);
    for (const name of [
      'retention',
      'export-cleanup',
      'deliverability',
      'places-refresh',
      'send-sweep',
    ] as const) {
      await runJob(p, name, {});
    }
    await runJob(p, 'unknown' as never, {});
  });
});
