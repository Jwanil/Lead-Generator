import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { DRAFT_KINDS, REJECTION_REASONS } from '@leadgen/core/domain';
import type { Db } from '@leadgen/db';
import {
  ApprovalError,
  approveDraft,
  draftStageReview,
  editDraft,
  listApprovals,
  rejectDraft,
  resolveStuckSend,
  stuckSends,
} from '@leadgen/db/repo/approvals';
import { companyDetailsFromEnv } from '@leadgen/db/repo/compliance';
import { pinnedMessageId } from '@leadgen/integrations/mail';
import type { Context } from '../context';
import { adminProcedure, protectedProcedure, reviewerProcedure, router } from '../init';

// The Approvals queue. Nothing here sends: approve enqueues a `send` job after the approval
// commits, and the send worker runs assertSendable() before Mailer.send() (hard rule 1).

const draftId = z.uuid();
const subject = z.string().max(300);
const body = z.string().max(20_000);

/** Footer details and the meeting link, read from the same env keys as the worker. */
function config() {
  const link = process.env.MEETING_LINK_URL?.trim();
  return { companyDetails: companyDetailsFromEnv(process.env), meetingLinkUrl: link || null };
}

const TRPC_CODE = {
  not_found: 'NOT_FOUND',
  conflict: 'CONFLICT',
  invalid: 'BAD_REQUEST',
} as const;

/**
 * Maps ApprovalError to a tRPC error. The message is the comma-separated problem codes
 * (e.g. `contains_footer, placeholder_left`), which the page translates.
 */
async function mapped<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ApprovalError) {
      throw new TRPCError({
        code: TRPC_CODE[err.code],
        message: err.problems.join(', ') || err.code,
        cause: err,
      });
    }
    throw err;
  }
}

const sendJob = (ctx: Context, id: string, jobId: string) =>
  ctx.enqueue('send', 'draft', { draftId: id }, { jobId });

/** Approves one draft; `subject`/`body` (the text on screen) are saved first when they differ. */
function approveOne(
  db: Db | Parameters<Parameters<Db['transaction']>[0]>[0],
  a: {
    draftId: string;
    userId: string;
    subject?: string;
    body?: string;
    now: Date;
    requireKind?: 'follow_up';
  },
) {
  const { companyDetails, meetingLinkUrl } = config();
  return approveDraft(db, {
    draftId: a.draftId,
    userId: a.userId,
    now: a.now,
    companyDetails,
    meetingLinkUrl,
    ...(a.subject !== undefined ? { subject: a.subject } : {}),
    ...(a.body !== undefined ? { body: a.body } : {}),
    ...(a.requireKind ? { requireKind: a.requireKind } : {}),
  });
}

export const approvalsRouter = router({
  /** Drafts waiting for approval, oldest first. */
  list: protectedProcedure
    .input(
      z.object({
        kind: z.enum(DRAFT_KINDS).optional(),
        country: z
          .string()
          .regex(/^[A-Za-z]{2}$/)
          .optional(),
      }),
    )
    .query(({ ctx, input }) => listApprovals(ctx.db, input)),

  /** The email exactly as it will be sent, plus the draft-stage gate reasons as warnings. */
  preview: protectedProcedure
    .input(z.object({ draftId, subject: subject.optional(), body: body.optional() }))
    .query(({ ctx, input }) =>
      mapped(() =>
        draftStageReview(ctx.db, {
          draftId: input.draftId,
          now: new Date(),
          companyDetails: config().companyDetails,
          ...(input.subject !== undefined ? { subject: input.subject } : {}),
          ...(input.body !== undefined ? { body: input.body } : {}),
        }),
      ),
    ),

  /** Saves an edit (text checks enforced) and re-runs the draft-stage gate. */
  edit: reviewerProcedure.input(z.object({ draftId, subject, body })).mutation(({ ctx, input }) =>
    mapped(async () => {
      const { companyDetails, meetingLinkUrl } = config();
      await editDraft(ctx.db, { ...input, meetingLinkUrl });
      const r = await draftStageReview(ctx.db, {
        draftId: input.draftId,
        now: new Date(),
        companyDetails,
      });
      return { warnings: r.warnings };
    }),
  ),

  /** Approves one draft (with the text on screen when given) and enqueues its send. */
  approve: reviewerProcedure
    .input(z.object({ draftId, subject: subject.optional(), body: body.optional() }))
    .mutation(({ ctx, input }) =>
      mapped(async () => {
        const r = await approveOne(ctx.db, {
          ...input,
          userId: ctx.session.userId,
          now: new Date(),
        });
        await sendJob(ctx, input.draftId, `send.${input.draftId}`);
        ctx.logger.info(
          { draftId: input.draftId, leadId: r.leadId, kind: r.kind, userId: ctx.session.userId },
          'draft approved',
        );
        return { draftId: input.draftId, ...r };
      }),
    ),

  reject: reviewerProcedure
    .input(
      z.object({
        draftId,
        reason: z.enum(REJECTION_REASONS),
        note: z.string().max(2000).nullable(),
      }),
    )
    .mutation(({ ctx, input }) =>
      mapped(async () => {
        await rejectDraft(ctx.db, { ...input, userId: ctx.session.userId });
        return { draftId: input.draftId };
      }),
    ),

  /** All or nothing: every id must be a pending follow-up that passes the approval checks. */
  batchApproveFollowUps: reviewerProcedure
    .input(z.object({ draftIds: z.array(draftId).min(1).max(100) }))
    .mutation(({ ctx, input }) =>
      mapped(async () => {
        const ids = [...new Set(input.draftIds)];
        const now = new Date();
        await ctx.db.transaction(async (tx) => {
          for (const id of ids) {
            await approveOne(tx, {
              draftId: id,
              userId: ctx.session.userId,
              now,
              requireKind: 'follow_up',
            });
          }
        });
        for (const id of ids) await sendJob(ctx, id, `send.${id}`);
        return { approved: ids.length };
      }),
    ),

  /** Drafts the send worker left in `sending` without a message row (admin only). */
  stuckSends: adminProcedure.query(({ ctx }) => stuckSends(ctx.db, new Date())),

  /** An admin's answer after checking the mailbox's Sent folder. */
  resolveStuckSend: adminProcedure
    .input(z.object({ draftId, outcome: z.enum(['mark_sent', 'return_to_approved']) }))
    .mutation(({ ctx, input }) =>
      mapped(async () => {
        const now = new Date();
        const r = await resolveStuckSend(ctx.db, {
          ...input,
          userId: ctx.session.userId,
          now,
          companyDetails: config().companyDetails,
          messageIdFor: pinnedMessageId,
        });
        if (input.outcome === 'return_to_approved') {
          // A fresh job id: the original send.<id> job already ran. The worker passes the
          // gate again and reuses the draft's pinned Message-ID.
          await sendJob(ctx, input.draftId, `send.${input.draftId}.manual${now.getTime()}`);
        }
        ctx.logger.info(
          { draftId: input.draftId, leadId: r.leadId, outcome: input.outcome },
          'stuck send resolved',
        );
        return { draftId: input.draftId, ...r };
      }),
    ),
});
