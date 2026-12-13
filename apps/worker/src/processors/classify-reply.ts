import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 25 implements the classify-reply processor.
export function createClassifyReplyProcessor(deps: WorkerDeps): Processor<'classify-reply'> {
  return async (job) => {
    deps.logger.warn(
      { queue: 'classify-reply', job: job.name, id: job.id },
      'processor not implemented',
    );
  };
}
