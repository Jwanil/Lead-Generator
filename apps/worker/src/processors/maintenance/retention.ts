import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { deleteLeadsAndOrphans, expiredLeads } from '@leadgen/db/repo/maintenance';
import type { Processor, WorkerDeps } from '../../deps';

/**
 * Daily: deletes leads (not won) idle for 12 months, their orphaned companies (contacts,
 * messages, audits cascade) and each deleted company's screenshot folder. Suppression rows are
 * never touched: they are permanent and insert-only.
 */
export function createRetentionHandler(deps: WorkerDeps): Processor<'maintenance'> {
  return async () => {
    const expired = await expiredLeads(deps.db, deps.now());
    const { leads, companies } = await deleteLeadsAndOrphans(
      deps.db,
      expired.map((e) => e.leadId),
    );
    for (const id of companies) {
      await rm(join(deps.dataDir, 'screenshots', id), { recursive: true, force: true });
    }
    deps.logger.info(
      {
        queue: 'maintenance',
        job: 'retention',
        leads,
        companies: companies.length,
        companyIds: companies,
      },
      'retention done',
    );
  };
}
