import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import type { QueueName } from '@leadgen/integrations';
import {
  JOB_RETENTION,
  repeatableSchedules,
  scheduleHeartbeat,
  scheduleRepeatables,
} from './schedule';

// TEST_REDIS_DB (optional, 0-15) moves the test to its own Redis database, so worktrees that
// share one Redis do not see each other's keys (see .env.example, "Test isolation").
const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
if (process.env.TEST_REDIS_DB) redisUrl.pathname = `/${Number(process.env.TEST_REDIS_DB)}`;
const connection = new Redis(redisUrl.toString(), {
  maxRetriesPerRequest: null,
});
// A throwaway key prefix, so this never touches the real `system` queue.
const queue = new Queue('system', { connection, prefix: `leadgen-test-${randomUUID()}` });

const prefix = `leadgen-test-${randomUUID()}`;
const others = new Map<QueueName, Queue>();
const queueFor = (name: QueueName) => {
  let q = others.get(name);
  if (!q) others.set(name, (q = new Queue(name, { connection, prefix })));
  return q;
};

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  for (const q of others.values()) {
    await q.obliterate({ force: true });
    await q.close();
  }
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

describe('scheduleRepeatables', () => {
  it('upserts one poll per mailbox plus the scans, polls and nightly/weekly jobs', async () => {
    await scheduleRepeatables(queueFor, ['in', 'us']);
    await scheduleRepeatables(queueFor, ['in', 'us']);
    const polls = await queueFor('ingest-reply').getJobSchedulers();
    expect(polls.map((s) => [s.key, s.every]).sort()).toEqual([
      ['poll.in', 240_000],
      ['poll.us', 240_000],
    ]);
    expect((await queueFor('follow-up').getJobScheduler('follow-up.scan'))?.every).toBe(900_000);
    expect((await queueFor('calendar').getJobScheduler('calendar.poll'))?.every).toBe(300_000);
    const maint = await queueFor('maintenance').getJobSchedulers();
    expect(Object.fromEntries(maint.map((s) => [s.key, s.pattern]))).toEqual({
      'maintenance.retention': '30 2 * * *',
      'maintenance.export-cleanup': '0 3 * * *',
      'maintenance.places-refresh': '0 4 * * *',
      'maintenance.deliverability': '5 * * * *',
      'maintenance.send-sweep': '20 * * * *',
    });
    const learning = await queueFor('learning').getJobSchedulers();
    expect(Object.fromEntries(learning.map((s) => [s.key, s.pattern]))).toEqual({
      'learning.train-model': '0 5 * * 0',
      'learning.rejection-summary': '0 6 * * 1',
      'learning.ab-report': '15 6 * * 1',
    });
    const [next] = await queueFor('ingest-reply').getJobs(['delayed', 'waiting']);
    expect(next?.name).toBe('poll');
    expect(next?.opts).toMatchObject(JOB_RETENTION);
  });

  it('never uses ":" in scheduler ids', () => {
    for (const s of repeatableSchedules(['in', 'us'])) expect(s.id).not.toContain(':');
  });
});
