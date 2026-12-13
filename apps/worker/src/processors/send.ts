import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 23 implements the send processor.
export function createSendProcessor(deps: WorkerDeps): Processor<'send'> {
  return async (job) => {
    deps.logger.warn({ queue: 'send', job: job.name, id: job.id }, 'processor not implemented');
  };
}
