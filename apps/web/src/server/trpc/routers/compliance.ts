import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { exportFileName, prepareExport, type SafeTable } from '@leadgen/core/export';
import { exportLog } from '@leadgen/db';
import {
  accessBundleRows,
  addHoliday,
  completeDataRequest,
  createDataRequest,
  deleteHoliday,
  eraseSubject,
  getDataRequest,
  listDataRequests,
  listHolidays,
  listMailboxes,
  listPolicies,
  listSuppressions,
  markPolicyReviewed,
  rejectDataRequest,
  updateMailbox,
  updatePolicy,
} from '@leadgen/db/repo/compliance-admin';
import { getKillSwitch, setKillSwitch } from '@leadgen/db/repo/settings';
import { addSuppression } from '@leadgen/db/repo/suppression';
import { messages } from '@/i18n/messages';
import { adminProcedure, protectedProcedure, reviewerProcedure, router } from '../init';
import { requestSendSweep } from '../../send-sweep';

const country = z
  .string()
  .trim()
  .length(2)
  .transform((s) => s.toUpperCase());
const email = z.string().trim().email().max(320);
const domain = z
  .string()
  .trim()
  .min(3)
  .max(253)
  .regex(/^[^\s@/]+\.[^\s@/]+$/, 'Not a domain');
const uuid = z.string().uuid();

// Suppression is permanent and insert-only (AGENTS hard rule 4): this router offers a list and
// an add, and no procedure that removes or edits a suppression row.
const addSuppressionInput = z
  .object({ email: email.optional(), domain: domain.optional() })
  .refine((v) => v.email || v.domain, { message: 'An email or a domain is required' });

const requestInput = z
  .object({
    kind: z.enum(['access', 'erasure', 'grievance']),
    email: email.optional(),
    domain: domain.optional(),
    country,
    details: z.string().trim().max(2000).optional(),
  })
  .refine((v) => v.email || v.domain, { message: 'An email or a domain is required' });

const policyInput = z.object({
  country,
  emailAllowed: z.boolean().optional(),
  requiresConsent: z.boolean().optional(),
  allowSoleTraders: z.boolean().optional(),
  sendDays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  sendWindowLocal: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d-(([01]\d|2[0-3]):[0-5]\d|24:00)$/)
    .nullable()
    .optional(),
  dailyCap: z.number().int().min(0).max(100_000).nullable().optional(),
  footerTemplateKey: z.string().trim().max(100).nullable().optional(),
  privacyNoticeUrl: z.string().trim().url().max(500).nullable().optional(),
});

function tableToObjects(t: SafeTable): Record<string, string | number | null>[] {
  return t.rows.map((row) => Object.fromEntries(t.columns.map((c, i) => [c.key, row[i] ?? null])));
}

async function openRequest(
  ctx: { db: Parameters<typeof getDataRequest>[0] },
  id: string,
  kind?: 'access' | 'erasure',
) {
  const r = await getDataRequest(ctx.db, id);
  if (!r) throw new TRPCError({ code: 'NOT_FOUND' });
  if (r.status !== 'open' || (kind && r.kind !== kind))
    throw new TRPCError({ code: 'BAD_REQUEST' });
  return r;
}

export const complianceRouter = router({
  suppressions: protectedProcedure
    .input(
      z.object({
        q: z.string().trim().max(200).optional(),
        page: z.number().int().min(1).default(1),
      }),
    )
    .query(({ ctx, input }) => listSuppressions(ctx.db, input)),

  addSuppression: reviewerProcedure.input(addSuppressionInput).mutation(async ({ ctx, input }) => {
    await addSuppression(ctx.db, { email: input.email, domain: input.domain, reason: 'manual' });
    return { ok: true as const };
  }),

  requests: protectedProcedure.query(({ ctx }) => listDataRequests(ctx.db)),

  createRequest: reviewerProcedure.input(requestInput).mutation(async ({ ctx, input }) => ({
    id: await createDataRequest(ctx.db, input, new Date()),
  })),

  /** A JSON bundle of everything held about the subject, through prepareExport (no Places content). */
  completeAccess: adminProcedure.input(z.object({ id: uuid })).mutation(async ({ ctx, input }) => {
    await openRequest(ctx, input.id, 'access');
    const now = new Date();
    const rows = await accessBundleRows(ctx.db, input.id);
    const columns = [
      'companyName',
      'publicEmail',
      'website',
      'country',
      'city',
      'stage',
      'grade',
      'conversionScore',
      'needs',
      'campaign',
      'lastContactAt',
      'nextActionAt',
    ] as const;
    const bundle = prepareExport(
      rows,
      {
        page: 'compliance',
        format: 'json',
        filters: {},
        sort: { key: 'createdAt', dir: 'asc' },
        columns: [...columns],
      },
      { now },
    );
    const fileName = exportFileName('compliance', 'json', now, 'json');
    const json = JSON.stringify(
      {
        generatedAt: now.toISOString(),
        requestId: input.id,
        leads: tableToObjects(bundle.leads),
        needs: tableToObjects(bundle.needs),
        activity: tableToObjects(bundle.activity),
      },
      null,
      2,
    );
    await ctx.db.transaction(async (tx) => {
      const [log] = await tx
        .insert(exportLog)
        .values({
          userId: ctx.session.userId,
          format: 'json',
          page: 'compliance',
          filters: {},
          columns: bundle.columns,
          rowCount: bundle.rowCount,
          fileName,
        })
        .returning({ id: exportLog.id });
      await completeDataRequest(tx, input.id, ctx.session.userId, now, log!.id);
    });
    return { fileName, json, rowCount: bundle.rowCount };
  }),

  /** No confirmation email is sent: that would be a second outbound path outside the gate. */
  completeErasure: adminProcedure.input(z.object({ id: uuid })).mutation(async ({ ctx, input }) => {
    await openRequest(ctx, input.id, 'erasure');
    const r = await eraseSubject(ctx.db, input.id, ctx.session.userId, new Date());
    return { ...r, confirmationText: messages.Compliance.erasure.confirmationTemplate };
  }),

  rejectRequest: adminProcedure
    .input(z.object({ id: uuid, reason: z.string().trim().min(1).max(1000) }))
    .mutation(async ({ ctx, input }) => {
      await openRequest(ctx, input.id);
      await rejectDataRequest(ctx.db, input.id, ctx.session.userId, input.reason, new Date());
      return { ok: true as const };
    }),

  policies: protectedProcedure.query(({ ctx }) => listPolicies(ctx.db)),

  updatePolicy: adminProcedure.input(policyInput).mutation(async ({ ctx, input }) => {
    const { country: c, ...patch } = input;
    await updatePolicy(ctx.db, c, patch);
    return { ok: true as const };
  }),

  markReviewed: adminProcedure.input(z.object({ country })).mutation(async ({ ctx, input }) => {
    await markPolicyReviewed(ctx.db, input.country, ctx.session.userId, new Date());
    return { ok: true as const };
  }),

  mailboxes: protectedProcedure.query(({ ctx }) => listMailboxes(ctx.db)),

  updateMailbox: adminProcedure
    .input(
      z.object({
        id: z.string().min(1).max(50),
        dailyNewContactCap: z.number().int().min(1).max(100).optional(),
        paused: z.boolean().optional(),
        pausedReason: z.string().trim().max(500).nullable().optional(),
        warmupStartedAt: z.coerce.date().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...patch } = input;
      await updateMailbox(ctx.db, id, patch);
      if (patch.paused === false) await requestSendSweep(ctx, 'mailbox_unpaused');
      return { ok: true as const };
    }),

  killSwitch: protectedProcedure.query(async ({ ctx }) => ({
    engaged: await getKillSwitch(ctx.db),
  })),

  setKillSwitch: adminProcedure
    .input(z.object({ engaged: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await setKillSwitch(ctx.db, input.engaged, ctx.session.userId);
      if (!input.engaged) await requestSendSweep(ctx, 'kill_switch_off');
      return { engaged: input.engaged };
    }),

  holidays: protectedProcedure
    .input(z.object({ country, year: z.number().int().min(2000).max(2100) }))
    .query(({ ctx, input }) => listHolidays(ctx.db, input.country, input.year)),

  addHoliday: adminProcedure
    .input(
      z.object({
        country,
        date: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/),
        name: z.string().trim().min(1).max(100),
      }),
    )
    .mutation(async ({ ctx, input }) => ({
      id: await addHoliday(ctx.db, input, ctx.session.userId),
    })),

  /** Removes an admin-entered holiday row only. */
  deleteHoliday: adminProcedure.input(z.object({ id: uuid })).mutation(async ({ ctx, input }) => {
    await deleteHoliday(ctx.db, input.id);
    return { ok: true as const };
  }),
});
