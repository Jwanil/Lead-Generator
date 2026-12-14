import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Redis } from 'ioredis';
import type { Role } from '@leadgen/core/domain';
import { MemoryUsageTracker } from '@leadgen/core/usage';
import type { Db } from '@leadgen/db';
import { insertUser, testRedisUrl } from '@leadgen/db/testing';
import {
  createIntegrations,
  createLogger,
  createRecordingEnqueue,
  type EnqueuedJob,
  type Integrations,
} from '@leadgen/integrations';
import type { Context } from './context';
import { createCallerFactory } from './init';
import { appRouter } from './root';

/** Router tests use this database (created and migrated by src/test-global-setup.ts). */
export const WEB_TEST_DB = 'leadgen_web_test';

const createCaller = createCallerFactory(appRouter);

export interface TestCaller {
  caller: ReturnType<typeof createCaller>;
  ctx: Context;
  /** Jobs the procedures enqueued (deduped by queue + jobId, like BullMQ). */
  enqueued: EnqueuedJob[];
  /** The app_user the session belongs to; null when signed out. */
  userId: string | null;
  usage: MemoryUsageTracker;
}

/**
 * A caller for router tests. `role` (default admin) inserts an app_user with that role and
 * signs in as it; `role: null` is a signed-out caller; `userId` reuses an existing user.
 * Integrations are every fake (built on first use, data dir in a fresh tmp folder) unless
 * overridden; enqueue only records. Call resetData(db) from @leadgen/db/testing in beforeEach.
 */
export async function createTestCaller(o: {
  role?: Role | null;
  db: Db;
  userId?: string;
  integrations?: Partial<Integrations>;
}): Promise<TestCaller> {
  const role = o.role === undefined ? 'admin' : o.role;
  let session: Context['session'] = null;
  if (role) {
    const u = o.userId
      ? { id: o.userId, email: 'existing@example.com' }
      : await insertUser(o.db, role);
    session = { userId: u.id, email: u.email, role };
  }
  const enqueue = createRecordingEnqueue();
  const usage = new MemoryUsageTracker();
  const logger = createLogger('web-test', {
    dir: join(tmpdir(), 'leadgen-web-test-logs'),
    level: 'silent',
  });
  let integrations: Integrations | undefined;
  const ctx: Context = {
    session,
    db: o.db,
    enqueue,
    logger,
    getIntegrations: () =>
      (integrations ??= {
        ...createIntegrations(
          {},
          {
            usage,
            // Never connects: no fake adapter touches Redis.
            redis: new Redis(testRedisUrl(), { lazyConnect: true, keyPrefix: 'leadgen:test:' }),
            logger,
            dataDir: mkdtempSync(join(tmpdir(), 'leadgen-web-test-')),
            mailboxes: [],
          },
        ),
        ...o.integrations,
      }),
  };
  return {
    caller: createCaller(ctx),
    ctx,
    enqueued: enqueue.jobs,
    userId: session?.userId ?? null,
    usage,
  };
}
