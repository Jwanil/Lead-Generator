import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 25 implements the calendar processor.
export function createCalendarProcessor(deps: WorkerDeps): Processor<'calendar'> {
  return async (job) => {
    deps.logger.warn({ queue: 'calendar', job: job.name, id: job.id }, 'processor not implemented');
  };
}
