import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 21 implements the analyze-needs processor.
export function createAnalyzeNeedsProcessor(deps: WorkerDeps): Processor<'analyze-needs'> {
  return async (job) => {
    deps.logger.warn(
      { queue: 'analyze-needs', job: job.name, id: job.id },
      'processor not implemented',
    );
  };
}
