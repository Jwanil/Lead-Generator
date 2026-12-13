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

/** Redis key the worker writes `{ "at": ISO }` to once a minute; the web app reads it. */
export const HEARTBEAT_KEY = 'leadgen:worker:heartbeat';
