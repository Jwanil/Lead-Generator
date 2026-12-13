import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 21 implements the score processor.
export function createScoreProcessor(deps: WorkerDeps): Processor<'score'> {
  return async (job) => {
    deps.logger.warn({ queue: 'score', job: job.name, id: job.id }, 'processor not implemented');
  };
}
