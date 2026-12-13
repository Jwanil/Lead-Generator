import { z } from 'zod';
import {
  campaignYield,
  deliverabilityStats,
  funnel,
  gradeDistribution,
  leadCountries,
  needBreakdown,
  overviewKpis,
  repliesToday,
  spendVsBudget,
} from '@leadgen/db/repo/analytics';
import { protectedProcedure, router } from '../init';

const market = z.string().regex(/^(ALL|[A-Z]{2})$/);

const serverTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const analyticsRouter = router({
  /** Everything the Overview page shows for one market and period. */
  overview: protectedProcedure
    .input(z.object({ market, from: z.date(), to: z.date() }))
    .query(async ({ ctx, input }) => {
      const now = new Date();
      const [kpis, stages, grades, campaigns, replies, spend, deliverability, markets] =
        await Promise.all([
          overviewKpis(ctx.db, input),
          funnel(ctx.db, input.market),
          gradeDistribution(ctx.db, input.market),
          campaignYield(ctx.db, input.market),
          repliesToday(ctx.db, now, serverTimeZone()),
          spendVsBudget(ctx.db, now),
          deliverabilityStats(ctx.db, { now, days: 7 }),
          leadCountries(ctx.db),
        ]);
      return {
        kpis,
        funnel: stages,
        grades,
        campaigns,
        repliesToday: replies,
        spend,
        deliverability,
        markets,
      };
    }),

  /** Campaign yield, service needs and the IN vs US comparison. */
  analytics: protectedProcedure.input(z.object({ market })).query(async ({ ctx, input }) => {
    const to = new Date();
    const from = new Date(to.getTime() - 90 * 86_400_000);
    const [campaigns, needs, india, us] = await Promise.all([
      campaignYield(ctx.db, input.market),
      needBreakdown(ctx.db, input.market),
      overviewKpis(ctx.db, { market: 'IN', from, to }),
      overviewKpis(ctx.db, { market: 'US', from, to }),
    ]);
    return { campaigns, needs, comparison: { IN: india, US: us }, from, to };
  }),
});
