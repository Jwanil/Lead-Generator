import type { Queue } from 'bullmq';

export const HEARTBEAT_EVERY_MS = 60_000;

/**
 * Keep only the latest heartbeat jobs. Without this BullMQ keeps every completed job, and a
 * job a minute piles up in Redis forever. Also used as the worker's defaults.
 */
export const JOB_RETENTION = {
  removeOnComplete: { count: 100 },
  removeOnFail: { count: 500 },
} as const;

export async function scheduleHeartbeat(queue: Queue, everyMs = HEARTBEAT_EVERY_MS): Promise<void> {
  await queue.upsertJobScheduler(
    'heartbeat',
    { every: everyMs },
    { name: 'heartbeat', opts: { ...JOB_RETENTION } },
  );
}
