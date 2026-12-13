import { RATE_LIMIT_ERROR } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { LlmRateLimitedError } from '@leadgen/integrations/llm';
import { withLlmGuard } from './llm-guard';

const job = { name: 'lead' as const, data: { leadId: 'l1' }, attemptsMade: 0 };

describe('withLlmGuard', () => {
  it('pauses the queue for retryAfterMs and throws the BullMQ rate-limit error', async () => {
    const worker = { rateLimit: vi.fn(async () => undefined) };
    const guarded = withLlmGuard<'analyze-needs'>(worker, async () => {
      throw new LlmRateLimitedError('usage limit reached', 15 * 60_000);
    });
    const err = (await guarded(job).catch((e: unknown) => e)) as Error;
    expect(worker.rateLimit).toHaveBeenCalledWith(900_000);
    expect(err.message).toBe(RATE_LIMIT_ERROR);
  });

  it('passes other errors and successes through untouched', async () => {
    const worker = { rateLimit: vi.fn(async () => undefined) };
    const boom = new Error('boom');
    await expect(
      withLlmGuard<'analyze-needs'>(worker, async () => {
        throw boom;
      })(job),
    ).rejects.toBe(boom);
    const ok = vi.fn(async () => undefined);
    await withLlmGuard<'analyze-needs'>(worker, ok)(job);
    expect(ok).toHaveBeenCalledWith(job);
    expect(worker.rateLimit).not.toHaveBeenCalled();
  });
});
