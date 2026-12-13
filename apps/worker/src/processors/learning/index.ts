import type { JobNames } from '@leadgen/integrations';
import type { Processor, WorkerDeps } from '../../deps';
import { createTrainModelHandler } from './train-model';
import { createWeeklyReportsHandler } from './weekly-reports';

/** Routes each learning job name to its handler (Tasks 36 and 37 fill the handlers). */
export function createLearningProcessor(deps: WorkerDeps): Processor<'learning'> {
  const weekly = createWeeklyReportsHandler(deps);
  const handlers: Record<JobNames['learning'], Processor<'learning'>> = {
    'train-model': createTrainModelHandler(deps),
    'rejection-summary': weekly,
    'ab-report': weekly,
  };
  return async (job) => {
    const handler = handlers[job.name];
    if (!handler) {
      deps.logger.warn({ queue: 'learning', job: job.name }, 'unknown learning job');
      return;
    }
    await handler(job);
  };
}
