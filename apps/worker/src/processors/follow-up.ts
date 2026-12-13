import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 22 implements the follow-up processor.
export function createFollowUpProcessor(deps: WorkerDeps): Processor<'follow-up'> {
  return async (job) => {
    deps.logger.warn(
      { queue: 'follow-up', job: job.name, id: job.id },
      'processor not implemented',
    );
  };
}
