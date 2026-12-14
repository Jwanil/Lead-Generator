import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { JOB_RETENTION } from '../queues';
import { createEnqueue, createRecordingEnqueue } from './enqueue';
import { jobIds } from './jobs';

// TEST_REDIS_DB (optional, 0-15) moves the test to its own Redis database.
const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
if (process.env.TEST_REDIS_DB) redisUrl.pathname = `/${Number(process.env.TEST_REDIS_DB)}`;
const connection = new Redis(redisUrl.toString(), { maxRetriesPerRequest: null });
const prefix = `leadgen-test-${randomUUID()}`;
const enqueue = createEnqueue(connection, { prefix });
const check = new Queue('enrich', { connection, prefix });

afterAll(async () => {
  await check.obliterate({ force: true });
  await enqueue.close();
  await check.close();
  await connection.quit();
});

describe('createEnqueue', () => {
  it('adds a typed job with retention, and a repeated jobId only once', async () => {
    const id = jobIds.enrich('lead-1');
    await enqueue('enrich', 'company', { companyId: 'c1', leadId: 'lead-1' }, { jobId: id });
    await enqueue('enrich', 'company', { companyId: 'c1', leadId: 'lead-1' }, { jobId: id });
    const jobs = await check.getJobs(['waiting']);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.id).toBe('enrich.lead-1');
    expect(jobs[0]?.name).toBe('company');
    expect(jobs[0]?.opts).toMatchObject(JOB_RETENTION);
  });

  it('refuses job ids containing ":"', async () => {
    await expect(
      enqueue('enrich', 'company', { companyId: 'c', leadId: 'l' }, { jobId: 'enrich:l' }),
    ).rejects.toThrow(/must not contain/);
  });
});

describe('createRecordingEnqueue', () => {
  it('records jobs and dedupes by queue and jobId like BullMQ', async () => {
    const e = createRecordingEnqueue();
    await e('score', 'lead', { leadId: 'l1', trigger: 'manual' }, { jobId: 'score.l1' });
    await e('score', 'lead', { leadId: 'l1', trigger: 'manual' }, { jobId: 'score.l1' });
    await e('send', 'draft', { draftId: 'd1' }, { jobId: 'score.l1' });
    await e('follow-up', 'scan', {});
    expect(e.jobs.map((j) => j.queue)).toEqual(['score', 'send', 'follow-up']);
    expect(e.jobs[2]).toEqual({ queue: 'follow-up', name: 'scan', data: {} });
  });
});
