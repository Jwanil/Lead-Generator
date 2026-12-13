import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 18 implements the dedupe processor.
export function createDedupeProcessor(deps: WorkerDeps): Processor<'dedupe'> {
  return async (job) => {
    deps.logger.warn({ queue: 'dedupe', job: job.name, id: job.id }, 'processor not implemented');
  };
}
