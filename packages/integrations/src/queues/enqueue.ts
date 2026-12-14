import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { JOB_RETENTION, type QueueName } from '../queues';
import type { JobNames, JobPayloads } from './jobs';

export interface EnqueueOptions {
  jobId?: string;
  delay?: number;
}

/** Adds one typed job. A job whose `jobId` already exists in the queue is not added again. */
export type Enqueue = <Q extends QueueName>(
  queue: Q,
  name: JobNames[Q],
  data: JobPayloads[Q],
  opts?: EnqueueOptions,
) => Promise<void>;

/**
 * One BullMQ Queue per name on `connection`, created on first use, with JOB_RETENTION.
 * `prefix` (tests only) moves the queues away from the real `bull:` keys.
 */
export function createEnqueue(
  connection: Redis,
  o: { prefix?: string } = {},
): Enqueue & { close(): Promise<void> } {
  const queues = new Map<QueueName, Queue>();
  const enqueue = async <Q extends QueueName>(
    queue: Q,
    name: JobNames[Q],
    data: JobPayloads[Q],
    opts: EnqueueOptions = {},
  ): Promise<void> => {
    if (opts.jobId?.includes(':')) throw new Error(`job id must not contain ":" (${opts.jobId})`);
    let q = queues.get(queue);
    if (!q) {
      q = new Queue(queue, { connection, ...(o.prefix ? { prefix: o.prefix } : {}) });
      queues.set(queue, q);
    }
    await q.add(name, data, { ...JOB_RETENTION, jobId: opts.jobId, delay: opts.delay });
  };
  return Object.assign(enqueue, {
    close: async () => {
      await Promise.all([...queues.values()].map((q) => q.close()));
      queues.clear();
    },
  });
}

export interface EnqueuedJob {
  queue: QueueName;
  name: string;
  data: unknown;
  opts?: EnqueueOptions;
}

/**
 * An Enqueue for tests: records jobs in `jobs` instead of Redis, and ignores a job whose
 * `jobId` was already recorded on the same queue, like BullMQ does.
 */
export function createRecordingEnqueue(): Enqueue & { jobs: EnqueuedJob[] } {
  const jobs: EnqueuedJob[] = [];
  const enqueue = async <Q extends QueueName>(
    queue: Q,
    name: JobNames[Q],
    data: JobPayloads[Q],
    opts?: EnqueueOptions,
  ): Promise<void> => {
    if (opts?.jobId?.includes(':')) throw new Error(`job id must not contain ":" (${opts.jobId})`);
    if (opts?.jobId && jobs.some((j) => j.queue === queue && j.opts?.jobId === opts.jobId)) return;
    jobs.push({ queue, name, data, ...(opts ? { opts } : {}) });
  };
  return Object.assign(enqueue, { jobs });
}
