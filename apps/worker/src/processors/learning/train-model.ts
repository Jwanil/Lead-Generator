import type { Processor, WorkerDeps } from '../../deps';

// Task 2 stub: Task 36 implements this handler (dispatched from ./index.ts).
export function createTrainModelHandler(deps: WorkerDeps): Processor<'learning'> {
  return async (job) => {
    deps.logger.warn({ queue: 'learning', job: job.name, id: job.id }, 'handler not implemented');
  };
}
