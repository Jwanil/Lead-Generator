import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 19 implements the enrich processor.
export function createEnrichProcessor(deps: WorkerDeps): Processor<'enrich'> {
  return async (job) => {
    deps.logger.warn({ queue: 'enrich', job: job.name, id: job.id }, 'processor not implemented');
  };
}
