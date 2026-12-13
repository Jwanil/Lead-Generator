import type { Processor, WorkerDeps } from '../deps';

// Task 2 stub: Task 20 implements the audit processor.
export function createAuditProcessor(deps: WorkerDeps): Processor<'audit'> {
  return async (job) => {
    deps.logger.warn({ queue: 'audit', job: job.name, id: job.id }, 'processor not implemented');
  };
}
