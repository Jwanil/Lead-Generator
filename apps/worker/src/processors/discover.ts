import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 18 implements the discover processor.
export function createDiscoverProcessor(deps: WorkerDeps): Processor<'discover'> {
  return async (job) => {
    deps.logger.warn({ queue: 'discover', job: job.name, id: job.id }, 'processor not implemented');
  };
}
