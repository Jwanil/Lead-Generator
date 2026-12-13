import type { Processor, WorkerDeps } from '../../deps';

// Task 2 stub: Task 37 implements this handler for both rejection-summary and ab-report
// (dispatched from ./index.ts).
export function createWeeklyReportsHandler(deps: WorkerDeps): Processor<'learning'> {
  return async (job) => {
    deps.logger.warn({ queue: 'learning', job: job.name, id: job.id }, 'handler not implemented');
  };
}
