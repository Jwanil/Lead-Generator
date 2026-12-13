import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 25 implements the notify processor.
export function createNotifyProcessor(deps: WorkerDeps): Processor<'notify'> {
  return async (job) => {
    deps.logger.warn({ queue: 'notify', job: job.name, id: job.id }, 'processor not implemented');
  };
}
