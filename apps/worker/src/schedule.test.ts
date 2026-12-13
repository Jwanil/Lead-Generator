import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { JOB_RETENTION, scheduleHeartbeat } from './schedule';

// TEST_REDIS_DB (optional, 0-15) moves the test to its own Redis database, so worktrees that
// share one Redis do not see each other's keys (see .env.example, "Test isolation").
const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
if (process.env.TEST_REDIS_DB) redisUrl.pathname = `/${Number(process.env.TEST_REDIS_DB)}`;
const connection = new Redis(redisUrl.toString(), {
  maxRetriesPerRequest: null,
});
// A throwaway key prefix, so this never touches the real `system` queue.
const queue = new Queue('system', { connection, prefix: `leadgen-test-${randomUUID()}` });

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await connection.quit();
});

describe('scheduleHeartbeat', () => {
  it('caps retained heartbeat jobs (completed 100, failed 500)', async () => {
    await scheduleHeartbeat(queue);
    const scheduler = await queue.getJobScheduler('heartbeat');
    expect(scheduler?.every).toBe(60_000);
    expect(scheduler?.template?.opts).toMatchObject(JOB_RETENTION);

    const [next] = await queue.getJobs(['delayed', 'waiting']);
    expect(next?.name).toBe('heartbeat');
    expect(next?.opts).toMatchObject(JOB_RETENTION);
  });

  it('is idempotent (one scheduler however often the worker restarts)', async () => {
    await scheduleHeartbeat(queue);
    await scheduleHeartbeat(queue);
    expect(await queue.getJobSchedulersCount()).toBe(1);
  });
});
