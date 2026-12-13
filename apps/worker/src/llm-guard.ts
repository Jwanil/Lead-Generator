import { Worker } from 'bullmq';
import type { QueueName } from '@leadgen/integrations';
import { LlmRateLimitedError } from '@leadgen/integrations/llm';
import type { Processor } from './deps';

/**
 * For LLM queues: when the provider reports a usage or rate limit, pause the whole queue for
 * `retryAfterMs` and hand the job back without spending an attempt (BullMQ manual rate limit).
 */
export function withLlmGuard<Q extends QueueName>(
  worker: Pick<Worker, 'rateLimit'>,
  processor: Processor<Q>,
): Processor<Q> {
  return async (job) => {
    try {
      await processor(job);
    } catch (err) {
      if (err instanceof LlmRateLimitedError) {
        await worker.rateLimit(err.retryAfterMs);
        throw Worker.RateLimitError();
      }
      throw err;
    }
  };
}
