import { desc, eq } from 'drizzle-orm';
import { exportLog } from '@leadgen/db';
import { router, staffProcedure } from '../init';

export const exportsRouter = router({
  /** The caller's last 20 exports (the files stay downloadable for 30 days). */
  recent: staffProcedure.query(({ ctx }) =>
    ctx.db
      .select({
        id: exportLog.id,
        at: exportLog.at,
        format: exportLog.format,
        page: exportLog.page,
        rowCount: exportLog.rowCount,
        fileName: exportLog.fileName,
        encrypted: exportLog.encrypted,
        downloadable: exportLog.filePath,
        deletedAt: exportLog.deletedAt,
      })
      .from(exportLog)
      .where(eq(exportLog.userId, ctx.session.userId))
      .orderBy(desc(exportLog.at))
      .limit(20)
      .then((rows) =>
        rows.map(({ downloadable, ...r }) => ({ ...r, downloadable: !!downloadable })),
      ),
  ),
  /** What the dialog may offer: Google Sheets only when the integration is on. */
  options: staffProcedure.query(({ ctx }) => ({
    gsheets: ctx.getIntegrations().sheets !== null,
  })),
});
