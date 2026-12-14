import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Redis } from 'ioredis';
import pino from 'pino';
import { DEFAULT_API_BUDGETS, MemoryUsageTracker, type ApiBudgets } from '@leadgen/core/usage';
import type { Db } from '@leadgen/db';
import { TEST_COMPANY_DETAILS, createTestDb, testRedisUrl } from '@leadgen/db/testing';
import {
  createIntegrations,
  createRecordingEnqueue,
  type EnqueuedJob,
  type Integrations,
  type JobNames,
  type JobPayloads,
  type QueueName,
} from '@leadgen/integrations';
import { FakeRenderer } from '@leadgen/integrations/audit';
import type { Processor, WorkerConfig, WorkerDeps } from './deps';

export type { EnqueuedJob } from '@leadgen/integrations';

/** Monday 2026-12-14 05:30Z: 11:00 IST, and 23:30 CST on Sunday the 13th. */
export const DEFAULT_TEST_NOW = '2026-12-14T05:30:00Z';

export const TEST_MAILBOXES = [
  { id: 'in', country: 'IN', fromAddress: 'outreach-in@example.com' },
  { id: 'us', country: 'US', fromAddress: 'outreach-us@example.com' },
];

export const TEST_WORKER_CONFIG: WorkerConfig = {
  companyDetails: TEST_COMPANY_DETAILS,
  dashboardUrl: 'http://127.0.0.1:3000',
  meetingLinkUrl: 'https://calendar.example/book',
  sendJitterMaxMs: 0,
  crawlMaxPages: 10,
  llmProvider: 'fake',
  siteFetchMode: 'fake',
};

export { testRedisUrl };

export interface TestWorkerDeps extends WorkerDeps {
  enqueued: EnqueuedJob[];
  usage: MemoryUsageTracker;
  tmpDir: string;
  /** Ends the pool this created (not a passed-in db), quits Redis, removes tmpDir. */
  close(): Promise<void>;
}

/**
 * Dependencies for processor tests: leadgen_worker_test (call resetData(deps.db) in
 * beforeEach), a fresh tmp data dir, every fake integration (the fake mailer writes to
 * <tmpDir>/fake-outbox), a recording enqueue that dedupes by jobId like BullMQ, a fixed
 * clock, test COMPANY_* details and a real Redis connection (lazy) with key prefix
 * `leadgen:test:`. Change the clock with `deps.now = () => new Date(...)`.
 */
export async function createTestWorkerDeps(
  o: {
    db?: Db;
    integrations?: Partial<Integrations>;
    now?: Date;
    config?: Partial<WorkerConfig>;
    budgets?: ApiBudgets;
  } = {},
): Promise<TestWorkerDeps> {
  const own = o.db ? null : createTestDb('leadgen_worker_test');
  const db = o.db ?? own!.db;
  const tmpDir = await mkdtemp(join(tmpdir(), 'leadgen-worker-test-'));
  const logger = pino({ level: 'silent' });
  const redis = new Redis(testRedisUrl(), {
    keyPrefix: 'leadgen:test:',
    lazyConnect: true,
    maxRetriesPerRequest: null,
  });
  const fixed = o.now ?? new Date(DEFAULT_TEST_NOW);
  const enqueue = createRecordingEnqueue();
  // The tracker reads the clock through deps, so a test that moves deps.now moves it too.
  const holder: { now: () => Date } = { now: () => fixed };
  const usage = new MemoryUsageTracker(o.budgets ?? DEFAULT_API_BUDGETS, () => holder.now());
  const integrations: Integrations = {
    ...createIntegrations({}, { usage, redis, logger, dataDir: tmpDir, mailboxes: TEST_MAILBOXES }),
    // Never the machine's real Chromium: tests pass a renderer explicitly when they want one.
    renderer: new FakeRenderer(),
    ...o.integrations,
  };
  const deps: TestWorkerDeps = {
    db,
    redis,
    logger,
    integrations,
    enqueue,
    enqueued: enqueue.jobs,
    // Recorded jobs never run on their own; tests that need pending sends replace this.
    pendingSendDraftIds: async () => new Set<string>(),
    get now() {
      return holder.now;
    },
    set now(fn: () => Date) {
      holder.now = fn;
    },
    dataDir: tmpDir,
    config: { ...TEST_WORKER_CONFIG, ...o.config },
    usage,
    tmpDir,
    close: async () => {
      if (redis.status === 'wait') redis.disconnect();
      else await redis.quit().catch(() => redis.disconnect());
      await own?.pool.end();
      await rm(tmpDir, { recursive: true, force: true });
    },
  };
  return deps;
}

/** Runs a processor on a plain job object, as BullMQ would (`id` is the BullMQ job id). */
export async function runJob<Q extends QueueName>(
  p: Processor<Q>,
  name: JobNames[Q],
  data: JobPayloads[Q],
  attemptsMade = 0,
  id?: string,
): Promise<void> {
  await p({ ...(id !== undefined ? { id } : {}), name, data, attemptsMade });
}
