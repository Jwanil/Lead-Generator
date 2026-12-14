import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import { StageTransitionError } from '@leadgen/core/stages';
import { BudgetExceededError } from '@leadgen/core/usage';
import { company, lead, type Db } from '@leadgen/db';
import { recordActivity } from '@leadgen/db/repo/activity';
import { confirmCompanyDetails, getLeadDetail } from '@leadgen/db/repo/lead-detail';
import { recordMeeting, setNextAction } from '@leadgen/db/repo/replies';
import { applyStageEvent } from '@leadgen/db/repo/stages';
import { jobIds } from '@leadgen/integrations';
import type { PlaceReviewSnippet } from '@leadgen/integrations/places';
import { protectedProcedure, router, staffProcedure } from '../init';

const leadId = z.uuid();

export type LivePlaces =
  | { unavailable: 'no_place' | 'gone' | 'budget' }
  | {
      displayName: string;
      rating: number | null;
      userRatingCount: number | null;
      openingHours: string[] | null;
      googleMapsUri: string | null;
      reviews: PlaceReviewSnippet[];
    };

/** Events a person may fire from the lead page (all strict: a wrong stage is BAD_REQUEST). */
const STAGE_ACTIONS = [
  'meeting_booked',
  'proposal_sent',
  'mark_won',
  'mark_lost',
  'not_interested',
  'disqualify',
  'reopen',
] as const;

async function companyOf(
  ctx: { db: Db },
  id: string,
): Promise<{
  placeId: string | null;
  name: string;
  city: string | null;
  country: string;
}> {
  const [row] = await ctx.db
    .select({
      placeId: company.placeId,
      name: company.name,
      city: company.city,
      country: company.country,
    })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(eq(lead.id, id));
  if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
  return row;
}

export const leadDetailRouter = router({
  get: protectedProcedure.input(z.object({ leadId })).query(async ({ ctx, input }) => {
    const d = await getLeadDetail(ctx.db, input.leadId);
    if (!d) throw new TRPCError({ code: 'NOT_FOUND' });
    return d;
  }),

  /**
   * Live Places content for the company card. Fetched on demand through the Places client
   * (which caches in Redis only) and never written to the database.
   */
  livePlaces: protectedProcedure
    .input(z.object({ leadId }))
    .query(async ({ ctx, input }): Promise<LivePlaces> => {
      const { placeId } = await companyOf(ctx, input.leadId);
      if (!placeId) return { unavailable: 'no_place' as const };
      const { places } = ctx.getIntegrations();
      try {
        const details = await places.details(placeId);
        if (!details) return { unavailable: 'gone' as const };
        const reviews = await places.reviews(placeId);
        return {
          displayName: details.displayName,
          rating: details.rating,
          userRatingCount: details.userRatingCount,
          openingHours: details.regularOpeningHours?.weekdayDescriptions ?? null,
          googleMapsUri: details.googleMapsUri,
          reviews,
        };
      } catch (err) {
        if (err instanceof BudgetExceededError) return { unavailable: 'budget' as const };
        throw err;
      }
    }),

  confirmDetails: staffProcedure
    .input(
      z.object({
        leadId,
        name: z.string().trim().min(1).max(200).optional(),
        phoneE164: z
          .string()
          .regex(/^\+[1-9]\d{6,14}$/)
          .nullable()
          .optional(),
        addressText: z.string().trim().max(500).nullable().optional(),
        confirmed: z.literal(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await companyOf(ctx, input.leadId);
      await confirmCompanyDetails(ctx.db, {
        leadId: input.leadId,
        name: input.name,
        phoneE164: input.phoneE164,
        addressText: input.addressText === undefined ? undefined : input.addressText || null,
        userId: ctx.session.userId,
      });
    }),

  addNote: staffProcedure
    .input(z.object({ leadId, text: z.string().trim().min(1).max(5000) }))
    .mutation(async ({ ctx, input }) => {
      await companyOf(ctx, input.leadId);
      await recordActivity(ctx.db, {
        leadId: input.leadId,
        actor: 'user',
        type: ACTIVITY_TYPES.note,
        payload: { text: input.text, userId: ctx.session.userId },
      });
    }),

  setNextAction: staffProcedure
    .input(z.object({ leadId, at: z.date().nullable() }))
    .mutation(async ({ ctx, input }) => {
      await companyOf(ctx, input.leadId);
      await setNextAction(ctx.db, input.leadId, input.at);
    }),

  stageAction: staffProcedure
    .input(
      z.object({
        leadId,
        event: z.enum(STAGE_ACTIONS),
        reason: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await companyOf(ctx, input.leadId);
      try {
        await ctx.db.transaction(async (tx) => {
          await applyStageEvent(tx, {
            leadId: input.leadId,
            event: input.event,
            actor: 'user',
            userId: ctx.session.userId,
            strict: true,
            ...(input.reason ? { reason: input.reason } : {}),
          });
          if (input.event === 'meeting_booked') {
            await recordMeeting(tx, {
              leadId: input.leadId,
              contactId: null,
              startsAt: new Date(),
              source: 'manual',
              calendarEventId: null,
            });
            await recordActivity(tx, {
              leadId: input.leadId,
              actor: 'user',
              type: ACTIVITY_TYPES.meetingBooked,
              payload: { source: 'manual' },
            });
          }
        });
      } catch (err) {
        if (err instanceof StageTransitionError) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: err.message });
        }
        throw err;
      }
    }),

  /** Same as leads.queueDrafts for one lead: qualify a new lead, then queue the first-touch draft. */
  draftEmail: staffProcedure.input(z.object({ leadId })).mutation(async ({ ctx, input }) => {
    const [row] = await ctx.db
      .select({ stage: lead.stage })
      .from(lead)
      .where(eq(lead.id, input.leadId));
    if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
    if (row.stage !== 'new' && row.stage !== 'qualified') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'wrong_stage' });
    }
    if (row.stage === 'new') {
      await applyStageEvent(ctx.db, {
        leadId: input.leadId,
        event: 'qualify',
        actor: 'user',
        userId: ctx.session.userId,
      });
    }
    await ctx.enqueue(
      'draft',
      'create',
      { leadId: input.leadId, kind: 'first_touch', reason: 'manual' },
      { jobId: jobIds.firstDraft(input.leadId, new Date()) },
    );
  }),

  rescore: staffProcedure.input(z.object({ leadId })).mutation(async ({ ctx, input }) => {
    await companyOf(ctx, input.leadId);
    await ctx.enqueue('score', 'lead', { leadId: input.leadId, trigger: 'manual' });
  }),

  /** A Google-grounded answer shown on demand. Never stored (Gemini grounding display rules). */
  askGrounding: staffProcedure
    .input(z.object({ leadId, question: z.string().trim().min(3).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const c = await companyOf(ctx, input.leadId);
      const { grounding } = ctx.getIntegrations();
      if (!grounding) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'grounding_off' });
      }
      const where = [c.city, c.country].filter(Boolean).join(', ');
      const a = await grounding.ask(`${input.question}\n\nBusiness: ${c.name} (${where})`);
      return {
        answer: a.answer,
        sources: a.sources,
        searchEntryPointHtml: a.searchEntryPointHtml,
      };
    }),
});
