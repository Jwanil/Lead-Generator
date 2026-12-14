import { jobIds, type SendSweepTrigger } from '@leadgen/integrations';
import type { Context } from './trpc/context';

/**
 * Asks the worker for a send sweep (processors/maintenance/send-sweep.ts) after an operational
 * block was lifted, so approved drafts the gate blocked go out without waiting for the hourly
 * run. The sweep only enqueues `send` jobs; the send worker runs the full gate. A failed
 * enqueue is logged, not thrown: the change itself is committed and the hourly sweep catches up.
 */
export async function requestSendSweep(
  ctx: Pick<Context, 'enqueue' | 'logger'>,
  trigger: SendSweepTrigger,
  now: Date = new Date(),
): Promise<void> {
  try {
    await ctx.enqueue(
      'maintenance',
      'send-sweep',
      { trigger },
      { jobId: jobIds.sendSweepRun(trigger, now) },
    );
  } catch (err) {
    ctx.logger.warn(
      { trigger, err: err instanceof Error ? err.name : 'error' },
      'send sweep enqueue failed; the hourly sweep will catch up',
    );
  }
}
