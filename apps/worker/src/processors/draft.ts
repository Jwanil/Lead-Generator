import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 22 implements the draft processor.
export function createDraftProcessor(deps: WorkerDeps): Processor<'draft'> {
  return async (job) => {
    deps.logger.warn({ queue: 'draft', job: job.name, id: job.id }, 'processor not implemented');
  };
}
