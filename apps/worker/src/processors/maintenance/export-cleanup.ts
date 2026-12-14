import { rm } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { expiredExports, markExportDeleted } from '@leadgen/db/repo/maintenance';
import type { Processor, WorkerDeps } from '../../deps';

/** Daily: deletes export files older than 30 days and stamps export_log.deleted_at. */
export function createExportCleanupHandler(deps: WorkerDeps): Processor<'maintenance'> {
  return async () => {
    const root = resolve(deps.dataDir);
    const rows = await expiredExports(deps.db, deps.now());
    let deleted = 0;
    let skipped = 0;
    for (const row of rows) {
      if (row.filePath) {
        const path = resolve(root, row.filePath);
        const rel = relative(root, path);
        if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
          skipped++;
          deps.logger.warn(
            { queue: 'maintenance', job: 'export-cleanup', exportId: row.id },
            'export path outside the data dir; left in place',
          );
          continue;
        }
        await rm(path, { force: true }); // force: a missing file (ENOENT) is fine
      }
      await markExportDeleted(deps.db, row.id, deps.now());
      deleted++;
    }
    deps.logger.info(
      { queue: 'maintenance', job: 'export-cleanup', deleted, skipped },
      'export cleanup done',
    );
  };
}
