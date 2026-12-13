import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 24 implements the ingest-reply processor.
export function createIngestReplyProcessor(deps: WorkerDeps): Processor<'ingest-reply'> {
  return async (job) => {
    deps.logger.warn(
      { queue: 'ingest-reply', job: job.name, id: job.id },
      'processor not implemented',
    );
  };
}
