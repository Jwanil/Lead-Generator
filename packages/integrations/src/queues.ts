import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const QUEUE_NAMES = [
  'discover',
  'dedupe',
  'enrich',
  'audit',
  'analyze-needs',
  'score',
  'draft',
  'send',
  'ingest-reply',
  'classify-reply',
  'follow-up',
  'calendar',
  'notify',
  'maintenance',
  'learning',
  'system',
] as const;

export type QueueName = (typeof QUEUE_NAMES)[number];

/** BullMQ requires `maxRetriesPerRequest: null` on its connections. */
export function createRedisConnection(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null });
}

export function getQueue(name: QueueName, connection: Redis): Queue {
  return new Queue(name, { connection });
}

/**
 * Keep only recent finished jobs: without this BullMQ keeps every completed job in Redis.
 * Applied to every enqueued job and as the workers' defaults.
 */
export const JOB_RETENTION = {
  removeOnComplete: { count: 100 },
  removeOnFail: { count: 500 },
} as const;

/** Redis key the worker writes `{ "at": ISO }` to once a minute; the web app reads it. */
export const HEARTBEAT_KEY = 'leadgen:worker:heartbeat';
