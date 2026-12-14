import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import { toE164 } from '@leadgen/core/format';
import {
  clearClassification,
  inboundMessageInfo,
  listInbox,
  loadThread,
  recordConsent,
} from '@leadgen/db/repo/inbox';
import { recordActivity } from '@leadgen/db/repo/activity';
import { recordMeeting } from '@leadgen/db/repo/replies';
import { applyStageEvent } from '@leadgen/db/repo/stages';
import { protectedProcedure, router, staffProcedure } from '../init';

export const inboxRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        filter: z.enum(['needs_action', 'positive', 'non_english', 'all']),
        country: z.enum(['IN', 'US']).optional(),
        limit: z.number().int().min(1).max(100).default(30),
        cursor: z.string().optional(),
      }),
    )
    .query(({ ctx, input }) => listInbox(ctx.db, input)),

  thread: protectedProcedure
    .input(z.object({ leadId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const t = await loadThread(ctx.db, input.leadId);
      if (!t) throw new TRPCError({ code: 'NOT_FOUND' });
      return t;
    }),

  /** Clears the saved classification and queues classify-reply again (a fresh job id). */
  reclassify: staffProcedure
    .input(z.object({ messageId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const info = await inboundMessageInfo(ctx.db, input.messageId);
      if (!info) throw new TRPCError({ code: 'NOT_FOUND' });
      await clearClassification(ctx.db, input.messageId);
      await ctx.enqueue(
        'classify-reply',
        'message',
        { messageId: input.messageId },
        { jobId: `classify.${input.messageId}.r${Date.now()}` },
      );
      return { ok: true as const };
    }),

  /** A person records WhatsApp consent after reading the reply; the LLM only raises a flag. */
  recordConsent: staffProcedure
    .input(
      z.object({
        leadId: z.string().uuid(),
        contactId: z.string().uuid().nullable().optional(),
        phone: z.string().trim().min(1).max(40),
        evidenceMessageId: z.string().uuid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const info = await inboundMessageInfo(ctx.db, input.evidenceMessageId);
      if (!info || info.leadId !== input.leadId) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'evidence message not on this lead' });
      }
      const phoneE164 = toE164(input.phone, info.country);
      if (!phoneE164) throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid phone number' });
      const id = await recordConsent(ctx.db, {
        leadId: input.leadId,
        contactId: input.contactId ?? null,
        phoneE164,
        evidenceMessageId: input.evidenceMessageId,
        userId: ctx.session.userId,
      });
      return { id };
    }),

  markMeeting: staffProcedure
    .input(z.object({ leadId: z.string().uuid(), startsAt: z.date() }))
    .mutation(async ({ ctx, input }) => {
      const thread = await loadThread(ctx.db, input.leadId);
      if (!thread) throw new TRPCError({ code: 'NOT_FOUND' });
      await ctx.db.transaction(async (tx) => {
        await recordMeeting(tx, {
          leadId: input.leadId,
          contactId: null,
          startsAt: input.startsAt,
          source: 'manual',
          calendarEventId: null,
        });
        await applyStageEvent(tx, {
          leadId: input.leadId,
          event: 'meeting_booked',
          actor: 'user',
          userId: ctx.session.userId,
        });
        await recordActivity(tx, {
          leadId: input.leadId,
          actor: 'user',
          type: ACTIVITY_TYPES.meetingBooked,
          payload: { startsAt: input.startsAt.toISOString(), source: 'manual' },
        });
      });
      await ctx.enqueue(
        'score',
        'lead',
        { leadId: input.leadId, trigger: 'meeting' },
        { jobId: `score.meeting.manual.${input.leadId}.${input.startsAt.getTime()}` },
      );
      return { ok: true as const };
    }),
});
