import { Redis } from 'ioredis';
import type { EnqueueOptions, JobNames, JobPayloads, QueueName } from '@leadgen/integrations';
import { E2E_REDIS_URL } from '../constants';

/** Adds one job to the e2e Redis, as the web or a schedule would. Run drainWorker() after. */
export async function enqueueJob<Q extends QueueName>(
  queue: Q,
  name: JobNames[Q],
  data: JobPayloads[Q],
  opts?: EnqueueOptions,
): Promise<void> {
  // Loaded lazily: the package root pulls in JSON fixtures that Playwright's loader cannot
  // import, which would break the helpers barrel for every spec.
  const { createEnqueue } = await import('@leadgen/integrations');
  const redis = new Redis(E2E_REDIS_URL, { maxRetriesPerRequest: null });
  const enqueue = createEnqueue(redis);
  try {
    await enqueue(queue, name, data, opts);
  } finally {
    await enqueue.close();
    redis.disconnect();
  }
}
