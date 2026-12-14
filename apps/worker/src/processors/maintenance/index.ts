import type { JobNames } from '@leadgen/integrations';
import type { Processor, WorkerDeps } from '../../deps';
import { createDeliverabilityHandler } from './deliverability';
import { createExportCleanupHandler } from './export-cleanup';
import { createPlacesRefreshHandler } from './places-refresh';
import { createRetentionHandler } from './retention';
import { createSendSweepHandler } from './send-sweep';

/** Routes each maintenance job name to its handler (Task 35 fills the handlers). */
export function createMaintenanceProcessor(deps: WorkerDeps): Processor<'maintenance'> {
  const handlers: Record<JobNames['maintenance'], Processor<'maintenance'>> = {
    retention: createRetentionHandler(deps),
    'export-cleanup': createExportCleanupHandler(deps),
    deliverability: createDeliverabilityHandler(deps),
    'places-refresh': createPlacesRefreshHandler(deps),
    'send-sweep': createSendSweepHandler(deps),
  };
  return async (job) => {
    const handler = handlers[job.name];
    if (!handler) {
      deps.logger.warn({ queue: 'maintenance', job: job.name }, 'unknown maintenance job');
      return;
    }
    await handler(job);
  };
}
