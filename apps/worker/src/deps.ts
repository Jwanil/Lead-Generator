import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { CompanyDetails } from '@leadgen/core/compliance';
import { createDb, mailbox, type Db } from '@leadgen/db';
import { DbUsageTracker } from '@leadgen/db/repo/usage';
import {
  createEnqueue,
  createIntegrations,
  createLogger,
  createRedisConnection,
  loadIntegrationEnv,
  resolveDataDir,
  type Enqueue,
  type Integrations,
  type JobNames,
  type JobPayloads,
  type QueueName,
} from '@leadgen/integrations';

export interface WorkerConfig {
  companyDetails: CompanyDetails;
  dashboardUrl: string;
  meetingLinkUrl: string | null;
  sendJitterMaxMs: number;
  crawlMaxPages: number;
  llmProvider: 'fake' | 'claude-code' | 'claude-api';
  siteFetchMode: 'fake' | 'live';
}

export interface WorkerDeps {
  db: Db;
  redis: Redis;
  logger: Logger;
  integrations: Integrations;
  enqueue: Enqueue;
  /** Draft ids of `send` jobs still waiting, delayed or running (the send sweep skips them). */
  pendingSendDraftIds: () => Promise<Set<string>>;
  now: () => Date;
  dataDir: string;
  config: WorkerConfig;
}

/** What every processor is: BullMQ passes its Job, tests pass a plain object (runJob). */
export type Processor<Q extends QueueName> = (job: {
  id?: string;
  name: JobNames[Q];
  data: JobPayloads[Q];
  attemptsMade: number;
}) => Promise<void>;

const blankToNull = (v: string | undefined) => (v?.trim() ? v.trim() : null);

/**
 * COMPANY_* from env (empty means unset). Same contract as companyDetailsFromEnv in
 * @leadgen/db/repo/compliance (Task 6), read here so the worker starts before Task 6 lands.
 */
export function companyDetailsFromEnvLocal(env: NodeJS.ProcessEnv): CompanyDetails {
  return {
    legalName: blankToNull(env.COMPANY_LEGAL_NAME),
    postalAddress: blankToNull(env.COMPANY_POSTAL_ADDRESS),
    grievanceEmail: blankToNull(env.GRIEVANCE_CONTACT_EMAIL),
    privacyNoticeUrl: blankToNull(env.PRIVACY_NOTICE_URL),
  };
}

export function workerConfigFromEnv(env: NodeJS.ProcessEnv): WorkerConfig {
  const e = loadIntegrationEnv(env);
  return {
    companyDetails: companyDetailsFromEnvLocal(env),
    dashboardUrl: e.DASHBOARD_URL,
    meetingLinkUrl: blankToNull(e.MEETING_LINK_URL),
    sendJitterMaxMs: e.SEND_JITTER_MAX_MS,
    crawlMaxPages: e.CRAWL_MAX_PAGES,
    llmProvider: e.LLM_PROVIDER,
    siteFetchMode: e.SITE_FETCH_MODE,
  };
}

/**
 * Production dependencies: Postgres, Redis, the integrations chosen by env (fakes by
 * default; IntegrationConfigError when a real provider lacks keys), a DbUsageTracker, one
 * mailer and poller per `mailbox` row, and a BullMQ enqueue. `close()` releases them.
 */
export async function createWorkerDeps(
  env: NodeJS.ProcessEnv,
): Promise<WorkerDeps & { close(): Promise<void> }> {
  const config = workerConfigFromEnv(env);
  const logger = createLogger('worker');
  const { db, pool } = createDb(
    env.DATABASE_URL ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen',
  );
  const redis = createRedisConnection(env.REDIS_URL ?? 'redis://127.0.0.1:6379');
  redis.on('error', (err) => logger.error({ err }, 'redis error'));
  try {
    const mailboxes = await db
      .select({ id: mailbox.id, country: mailbox.country, fromAddress: mailbox.fromAddress })
      .from(mailbox)
      .orderBy(mailbox.id);
    const dataDir = resolveDataDir(env.DATA_DIR || './data');
    const integrations = createIntegrations(env, {
      usage: new DbUsageTracker(db),
      redis,
      logger,
      dataDir,
      mailboxes,
    });
    const enqueue = createEnqueue(redis);
    const sendQueue = new Queue('send', { connection: redis });
    const pendingSendDraftIds = async (): Promise<Set<string>> => {
      const jobs = await sendQueue.getJobs(['waiting', 'delayed', 'active', 'prioritized']);
      return new Set(
        jobs
          .map((j) => (j?.data as { draftId?: unknown } | undefined)?.draftId)
          .filter((id): id is string => typeof id === 'string'),
      );
    };
    return {
      db,
      redis,
      logger,
      integrations,
      enqueue,
      pendingSendDraftIds,
      now: () => new Date(),
      dataDir,
      config,
      close: async () => {
        await enqueue.close();
        await sendQueue.close();
        await integrations.renderer.close().catch(() => undefined);
        await Promise.allSettled([redis.quit(), pool.end()]);
      },
    };
  } catch (err) {
    await Promise.allSettled([redis.quit(), pool.end()]);
    throw err;
  }
}
