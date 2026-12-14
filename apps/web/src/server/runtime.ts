import 'server-only';
import { readFile } from 'node:fs/promises';
import { gte, sql } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { apiUsage, createDb } from '@leadgen/db';
import { mailboxStatus } from '@leadgen/db/repo/settings-admin';
import { DbUsageTracker } from '@leadgen/db/repo/usage';
import {
  createEnqueue,
  createIntegrations,
  createLogger,
  createRedisConnection,
  getQueue,
  resolveDataDir,
  type Enqueue,
  type Integrations,
  type QueueName,
} from '@leadgen/integrations';
import type { SystemHealthDeps } from './system-health';

// One db client, one Redis connection and one Queue per name for the whole
// server process (module-level singletons, created on first use).
let dbClient: ReturnType<typeof createDb> | undefined;
let redis: Redis | undefined;
let logger: ReturnType<typeof createLogger> | undefined;
const queues = new Map<QueueName, Queue>();
let enqueue: Enqueue | undefined;
let integrations: Integrations | undefined;

export function getLogger() {
  return (logger ??= createLogger('web'));
}

export function getDb() {
  return (dbClient ??= createDb(
    process.env.DATABASE_URL ?? 'postgres://leadgen:leadgen@127.0.0.1:5432/leadgen',
  )).db;
}

export function getRedis(): Redis {
  return (redis ??= createRedisConnection(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'));
}

export function getWebQueue(name: QueueName): Queue {
  let q = queues.get(name);
  if (!q) {
    q = getQueue(name, getRedis());
    queues.set(name, q);
  }
  return q;
}

/** Typed job producer for tRPC procedures (one BullMQ Queue per name, JOB_RETENTION applied). */
export function getEnqueue(): Enqueue {
  return (enqueue ??= createEnqueue(getRedis()));
}

/**
 * Provider adapters for the web process, built on first use from process.env. The web never
 * sends or polls mail (the worker does), so no mailers or pollers are created here. Throws
 * IntegrationConfigError when a real provider is selected without its keys.
 */
export function getIntegrations(): Integrations {
  return (integrations ??= createIntegrations(process.env, {
    usage: new DbUsageTracker(getDb()),
    redis: getRedis(),
    logger: getLogger(),
    dataDir: resolveDataDir(),
    mailboxes: [],
  }));
}

export function systemHealthDeps(): SystemHealthDeps {
  return {
    getQueueCounts: async (name) => {
      const c = await getWebQueue(name).getJobCounts('waiting', 'active', 'failed', 'delayed');
      return {
        waiting: c.waiting ?? 0,
        active: c.active ?? 0,
        failed: c.failed ?? 0,
        delayed: c.delayed ?? 0,
      };
    },
    getApiUsageSince: async (since) => {
      const rows = await getDb()
        .select({
          provider: apiUsage.provider,
          units: sql<number>`coalesce(sum(${apiUsage.units}), 0)::int`,
          costUsd: sql<number>`coalesce(sum(${apiUsage.costUsd}), 0)::float8`,
        })
        .from(apiUsage)
        .where(gte(apiUsage.at, since))
        .groupBy(apiUsage.provider)
        .orderBy(apiUsage.provider);
      return rows;
    },
    getMailboxes: () => mailboxStatus(getDb()),
    redis: getRedis(),
    readFile: async (path) => {
      try {
        return await readFile(path, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    now: () => new Date(),
    dataDir: resolveDataDir(),
    logger: getLogger(),
  };
}
