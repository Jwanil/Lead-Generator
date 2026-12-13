import type { Processor, WorkerDeps } from '../../deps';

// Task 2 stub: Task 35 implements this handler (dispatched from ./index.ts).
export function createDeliverabilityHandler(deps: WorkerDeps): Processor<'maintenance'> {
  return async (job) => {
    deps.logger.warn(
      { queue: 'maintenance', job: job.name, id: job.id },
      'handler not implemented',
    );
  };
}
