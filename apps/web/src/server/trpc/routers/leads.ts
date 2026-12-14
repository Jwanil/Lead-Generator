import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { GRADES, LEAD_STAGES, NEED_SERVICES, type LeadStage } from '@leadgen/core/domain';
import { SORT_KEYS } from '@/lib/lead-filters';
import { lead } from '@leadgen/db';
import { filterOptions, queryLeads } from '@leadgen/db/repo/leads-query';
import { applyStageEvent } from '@leadgen/db/repo/stages';
import { jobIds } from '@leadgen/integrations';
import { protectedProcedure, router, staffProcedure } from '../init';

const filtersSchema = z.object({
  country: z.array(z.string().regex(/^[A-Z]{2}$/)).optional(),
  grade: z.array(z.enum(GRADES)).optional(),
  stage: z.array(z.enum(LEAD_STAGES)).optional(),
  service: z.array(z.enum(NEED_SERVICES)).optional(),
  city: z.array(z.string().max(120)).optional(),
  campaignId: z.array(z.uuid()).optional(),
  q: z.string().max(200).optional(),
  minConversion: z.number().min(0).max(100).optional(),
});

const listInput = z.object({
  filters: filtersSchema,
  sort: z.object({ key: z.enum(SORT_KEYS as [string, ...string[]]), dir: z.enum(['asc', 'desc']) }),
  page: z.number().int().min(1),
  pageSize: z.union([z.literal(25), z.literal(50), z.literal(100)]),
});

const idsInput = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

export type SkipReason = 'wrong_stage' | 'not_found';
export interface BulkResult {
  changed: number;
  skipped: { id: string; reason: SkipReason }[];
}

/** Leads a first touch can still be drafted for. */
const DRAFTABLE: readonly LeadStage[] = ['new', 'qualified'];

export const leadsRouter = router({
  list: protectedProcedure.input(listInput).query(({ ctx, input }) =>
    queryLeads(ctx.db, {
      filters: input.filters,
      sort: input.sort as Parameters<typeof queryLeads>[1]['sort'],
      page: input.page,
      pageSize: input.pageSize,
    }),
  ),

  filterOptions: protectedProcedure.query(({ ctx }) => filterOptions(ctx.db)),

  bulkQualify: staffProcedure
    .input(idsInput)
    .mutation(async ({ ctx, input }): Promise<BulkResult> => {
      const out: BulkResult = { changed: 0, skipped: [] };
      for (const id of new Set(input.ids)) {
        const [row] = await ctx.db.select({ id: lead.id }).from(lead).where(eq(lead.id, id));
        if (!row) {
          out.skipped.push({ id, reason: 'not_found' });
          continue;
        }
        const r = await applyStageEvent(ctx.db, {
          leadId: id,
          event: 'qualify',
          actor: 'user',
          userId: ctx.session.userId,
        });
        if (r.changed) out.changed += 1;
        else out.skipped.push({ id, reason: 'wrong_stage' });
      }
      return out;
    }),

  bulkDisqualify: staffProcedure
    .input(idsInput.extend({ reason: z.string().trim().min(1).max(500) }))
    .mutation(async ({ ctx, input }): Promise<BulkResult> => {
      const out: BulkResult = { changed: 0, skipped: [] };
      for (const id of new Set(input.ids)) {
        const [row] = await ctx.db.select({ id: lead.id }).from(lead).where(eq(lead.id, id));
        if (!row) {
          out.skipped.push({ id, reason: 'not_found' });
          continue;
        }
        const r = await applyStageEvent(ctx.db, {
          leadId: id,
          event: 'disqualify',
          actor: 'user',
          userId: ctx.session.userId,
          reason: input.reason,
        });
        if (r.changed) out.changed += 1;
        else out.skipped.push({ id, reason: 'wrong_stage' });
      }
      return out;
    }),

  /**
   * Qualifies `new` leads, then enqueues a first-touch draft job (drafts still wait for human
   * approval; nothing is sent from here). Job ids are per lead and minute (jobIds.firstDraft):
   * a repeat in the same minute is a no-op, a later one (say after a rejection) is queued.
   */
  queueDrafts: staffProcedure
    .input(idsInput)
    .mutation(
      async ({ ctx, input }): Promise<{ queued: string[]; skipped: BulkResult['skipped'] }> => {
        const queued: string[] = [];
        const now = new Date();
        const skipped: BulkResult['skipped'] = [];
        for (const id of new Set(input.ids)) {
          const [row] = await ctx.db
            .select({ stage: lead.stage })
            .from(lead)
            .where(eq(lead.id, id));
          if (!row) {
            skipped.push({ id, reason: 'not_found' });
            continue;
          }
          if (!DRAFTABLE.includes(row.stage)) {
            skipped.push({ id, reason: 'wrong_stage' });
            continue;
          }
          if (row.stage === 'new') {
            await applyStageEvent(ctx.db, {
              leadId: id,
              event: 'qualify',
              actor: 'user',
              userId: ctx.session.userId,
            });
          }
          await ctx.enqueue(
            'draft',
            'create',
            { leadId: id, kind: 'first_touch', reason: 'manual' },
            { jobId: jobIds.firstDraft(id, now) },
          );
          queued.push(id);
        }
        return { queued, skipped };
      },
    ),
});
