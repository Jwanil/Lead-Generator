import { router } from './init';
import { analyticsRouter } from './routers/analytics';
import { approvalsRouter } from './routers/approvals';
import { campaignsRouter } from './routers/campaigns';
import { complianceRouter } from './routers/compliance';
import { exportsRouter } from './routers/exports';
import { inboxRouter } from './routers/inbox';
import { leadDetailRouter } from './routers/leadDetail';
import { leadsRouter } from './routers/leads';
import { learningRouter } from './routers/learning';
import { settingsRouter } from './routers/settings';

export const appRouter = router({
  campaigns: campaignsRouter,
  leads: leadsRouter,
  leadDetail: leadDetailRouter,
  approvals: approvalsRouter,
  inbox: inboxRouter,
  analytics: analyticsRouter,
  compliance: complianceRouter,
  settings: settingsRouter,
  exports: exportsRouter,
  learning: learningRouter,
});

export type AppRouter = typeof appRouter;
