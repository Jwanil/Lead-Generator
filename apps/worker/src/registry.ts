import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { JOB_RETENTION, QUEUE_NAMES, type QueueName } from '@leadgen/integrations';
import type { Processor, WorkerDeps } from './deps';
import { withLlmGuard } from './llm-guard';
import { createAnalyzeNeedsProcessor } from './processors/analyze-needs';
import { createAuditProcessor } from './processors/audit';
import { createCalendarProcessor } from './processors/calendar';
import { createClassifyReplyProcessor } from './processors/classify-reply';
import { createDedupeProcessor } from './processors/dedupe';
import { createDiscoverProcessor } from './processors/discover';
import { createDraftProcessor } from './processors/draft';
import { createEnrichProcessor } from './processors/enrich';
import { createFollowUpProcessor } from './processors/follow-up';
import { createIngestReplyProcessor } from './processors/ingest-reply';
import { createLearningProcessor } from './processors/learning';
import { createMaintenanceProcessor } from './processors/maintenance';
import { createNotifyProcessor } from './processors/notify';
import { createScoreProcessor } from './processors/score';
import { createSendProcessor } from './processors/send';
import { createSystemProcessor } from './processors/system';

export interface Limiter {
  max: number;
  duration: number;
}

export interface RegistryEntry<Q extends QueueName = QueueName> {
  queue: Q;
  create: (deps: WorkerDeps) => Processor<Q>;
  concurrency: number;
  limiter?: Limiter;
  /** LLM queues are wrapped in withLlmGuard. */
  llm?: boolean;
}

export type AnyRegistryEntry = { [Q in QueueName]: RegistryEntry<Q> }[QueueName];

export interface RegistryOptions {
  llmProvider: 'fake' | 'claude-code' | 'claude-api';
  /** LLM_BATCH_SIZE (claude-code only) */
  llmBatchSize: number;
  /** LLM_BATCH_INTERVAL_MS (claude-code only) */
  llmBatchIntervalMs: number;
}

/**
 * The limiter for LLM queues: LLM_BATCH_SIZE per LLM_BATCH_INTERVAL_MS with the Claude Code
 * CLI (plan usage), 50 a minute with the Claude API, none with the fake.
 */
export function llmLimiter(o: RegistryOptions): Limiter | undefined {
  if (o.llmProvider === 'claude-code')
    return { max: o.llmBatchSize, duration: o.llmBatchIntervalMs };
  if (o.llmProvider === 'claude-api') return { max: 50, duration: 60_000 };
  return undefined;
}

/** One entry per queue, in QUEUE_NAMES order. */
export function buildRegistry(o: RegistryOptions): AnyRegistryEntry[] {
  const llm = llmLimiter(o);
  const llmEntry = llm ? { llm: true, limiter: llm } : { llm: true };
  const entries: AnyRegistryEntry[] = [
    { queue: 'discover', create: createDiscoverProcessor, concurrency: 1 },
    { queue: 'dedupe', create: createDedupeProcessor, concurrency: 4 },
    { queue: 'enrich', create: createEnrichProcessor, concurrency: 4 },
    { queue: 'audit', create: createAuditProcessor, concurrency: 2 },
    { queue: 'analyze-needs', create: createAnalyzeNeedsProcessor, concurrency: 2, ...llmEntry },
    { queue: 'score', create: createScoreProcessor, concurrency: 4 },
    { queue: 'draft', create: createDraftProcessor, concurrency: 2, ...llmEntry },
    {
      queue: 'send',
      create: createSendProcessor,
      concurrency: 1,
      limiter: { max: 1, duration: 60_000 },
    },
    { queue: 'ingest-reply', create: createIngestReplyProcessor, concurrency: 1 },
    { queue: 'classify-reply', create: createClassifyReplyProcessor, concurrency: 2, ...llmEntry },
    { queue: 'follow-up', create: createFollowUpProcessor, concurrency: 1 },
    { queue: 'calendar', create: createCalendarProcessor, concurrency: 1 },
    { queue: 'notify', create: createNotifyProcessor, concurrency: 2 },
    { queue: 'maintenance', create: createMaintenanceProcessor, concurrency: 1 },
    { queue: 'learning', create: createLearningProcessor, concurrency: 1 },
    {
      queue: 'system',
      create: (deps) =>
        createSystemProcessor({ redis: deps.redis, logger: deps.logger, now: deps.now }),
      concurrency: 1,
    },
  ];
  const order = new Map<string, number>(QUEUE_NAMES.map((q, i) => [q, i]));
  return entries.sort((a, b) => order.get(a.queue)! - order.get(b.queue)!);
}

/**
 * One BullMQ Worker per registry entry, on `connection`. LLM entries are wrapped in
 * withLlmGuard. Used by main.ts (long-running) and drain.ts (until idle).
 */
export function startWorkers(
  deps: WorkerDeps,
  entries: AnyRegistryEntry[],
  connection: Redis,
): Worker[] {
  return entries.map((entry) => {
    const processor = (entry.create as (d: WorkerDeps) => Processor<QueueName>)(deps);
    // `handler` is read lazily inside the callback, after `worker` exists.
    const worker: Worker = new Worker(
      entry.queue,
      (job) =>
        handler({
          id: job.id,
          name: job.name as never,
          data: job.data,
          attemptsMade: job.attemptsMade,
        }),
      {
        connection,
        concurrency: entry.concurrency,
        ...(entry.limiter ? { limiter: entry.limiter } : {}),
        ...JOB_RETENTION,
      },
    );
    const handler = entry.llm ? withLlmGuard(worker, processor) : processor;
    worker.on('failed', (job, err) =>
      deps.logger.error({ queue: entry.queue, job: job?.name, id: job?.id, err }, 'job failed'),
    );
    worker.on('error', (err) => deps.logger.error({ queue: entry.queue, err }, 'worker error'));
    return worker;
  });
}
