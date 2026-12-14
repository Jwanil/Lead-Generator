import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { scoringConfigSchema } from '@leadgen/core/scoring';
import { companyDetailsFromEnv } from '@leadgen/db/repo/compliance';
import {
  activateScoringConfig,
  getActiveScoringConfig,
  listScoringConfigs,
  saveScoringConfig,
} from '@leadgen/db/repo/scoring-config';
import { getApiBudgets, setKillSwitch, setSetting } from '@leadgen/db/repo/settings';
import {
  deactivateScoringConfigs,
  getScoringConfigVersion,
  killSwitchStatus,
  listUsers,
  mailboxStatus,
  openLeadIds,
} from '@leadgen/db/repo/settings-admin';
import { usageSince } from '@leadgen/db/repo/usage';
import { DEFAULT_SCORING_CONFIG } from '@leadgen/core/scoring';
import { integrationKeyStatus, type IntegrationKeyStatus } from '@leadgen/integrations';
import type { Context } from '../context';
import { adminProcedure, protectedProcedure, router } from '../init';
import { requestSendSweep } from '../../send-sweep';

/** Key NAMES only, never values: the status of each integration area. */
export type ApiKeyStatus = IntegrationKeyStatus;

const nonNegative = z.number().min(0).nullable();
const budgetsInput = z.record(
  z.string().min(1),
  z.object({ dailyUnits: nonNegative, monthlyUnits: nonNegative, monthlyUsd: nonNegative }),
);

const COMPANY_ENV_KEYS = {
  legalName: 'COMPANY_LEGAL_NAME',
  postalAddress: 'COMPANY_POSTAL_ADDRESS',
  grievanceEmail: 'GRIEVANCE_CONTACT_EMAIL',
  privacyNoticeUrl: 'PRIVACY_NOTICE_URL',
} as const;

function startOfLocalDay(now: Date): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfLocalMonth(now: Date): Date {
  const d = startOfLocalDay(now);
  d.setDate(1);
  return d;
}

/** One score job per open lead; the id carries the config version so a re-run is deduped. */
async function rescoreOpenLeads(ctx: Context, version: number): Promise<number> {
  const ids = await openLeadIds(ctx.db);
  for (const leadId of ids) {
    await ctx.enqueue(
      'score',
      'lead',
      { leadId, trigger: 'config_changed' },
      { jobId: `score.cfg${version}.${leadId}` },
    );
  }
  return ids.length;
}

export const settingsRouter = router({
  /** Legal name, postal address and so on from env, and the env keys still unset. */
  companyDetails: protectedProcedure.query(() => {
    const details = companyDetailsFromEnv(process.env);
    const missing = (Object.keys(COMPANY_ENV_KEYS) as (keyof typeof COMPANY_ENV_KEYS)[])
      .filter((k) => !details[k])
      .map((k) => COMPANY_ENV_KEYS[k]);
    return { details, missing };
  }),

  mailboxes: protectedProcedure.query(async ({ ctx }) => mailboxStatus(ctx.db)),

  /** The kill switch as the send gate reads it: a missing or invalid row counts as engaged. */
  killSwitch: protectedProcedure.query(({ ctx }) => killSwitchStatus(ctx.db)),

  setKillSwitch: adminProcedure
    .input(z.object({ engaged: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await setKillSwitch(ctx.db, input.engaged, ctx.session.userId);
      if (!input.engaged) await requestSendSweep(ctx, 'kill_switch_off');
      return killSwitchStatus(ctx.db);
    }),

  apiKeyStatus: adminProcedure.query(async ({ ctx }): Promise<ApiKeyStatus[]> => {
    const boxes = await mailboxStatus(ctx.db);
    return integrationKeyStatus(process.env, boxes).map((s) => ({
      area: s.area,
      selected: s.selected,
      required: s.required,
      missing: s.missing,
    }));
  }),

  budgets: adminProcedure.query(({ ctx }) => getApiBudgets(ctx.db)),

  setBudgets: adminProcedure.input(budgetsInput).mutation(async ({ ctx, input }) => {
    await setSetting(ctx.db, 'api_budgets', input, ctx.session.userId);
    return input;
  }),

  /** Usage today and month to date (server time zone, like the budget guard). */
  usage: adminProcedure.query(async ({ ctx }) => {
    const now = new Date();
    const [day, month] = await Promise.all([
      usageSince(ctx.db, startOfLocalDay(now)),
      usageSince(ctx.db, startOfLocalMonth(now)),
    ]);
    const dayBy = new Map(day.map((r) => [`${r.provider}:${r.endpoint}`, r.units]));
    return month.map((r) => ({
      provider: r.provider,
      endpoint: r.endpoint,
      dayUnits: dayBy.get(`${r.provider}:${r.endpoint}`) ?? 0,
      monthUnits: r.units,
      monthUsd: r.costUsd,
    }));
  }),

  scoringConfigs: adminProcedure.query(async ({ ctx }) => {
    const [versions, active] = await Promise.all([
      listScoringConfigs(ctx.db),
      getActiveScoringConfig(ctx.db),
    ]);
    return { active: active.version, versions };
  }),

  /** One stored version's config; version 0 is the built-in defaults. */
  scoringConfig: adminProcedure
    .input(z.object({ version: z.number().int().min(0) }))
    .query(async ({ ctx, input }) => {
      if (input.version === 0) return { version: 0, note: null, config: DEFAULT_SCORING_CONFIG };
      const row = await getScoringConfigVersion(ctx.db, input.version);
      if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
      return row;
    }),

  saveScoringConfig: adminProcedure
    .input(z.object({ config: z.unknown(), note: z.string().trim().min(1).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const parsed = scoringConfigSchema.safeParse(input.config);
      if (!parsed.success) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: parsed.error.issues
            .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
            .join('\n'),
        });
      }
      const version = await saveScoringConfig(ctx.db, parsed.data, input.note, ctx.session.userId);
      const rescored = await rescoreOpenLeads(ctx, version);
      return { version, rescored };
    }),

  /** Version 0 reverts to the built-in defaults. Either way every open lead is rescored. */
  activateScoringConfig: adminProcedure
    .input(z.object({ version: z.number().int().min(0) }))
    .mutation(async ({ ctx, input }) => {
      if (input.version === 0) {
        await deactivateScoringConfigs(ctx.db);
      } else {
        if (!(await getScoringConfigVersion(ctx.db, input.version))) {
          throw new TRPCError({ code: 'NOT_FOUND' });
        }
        await activateScoringConfig(ctx.db, input.version);
      }
      const rescored = await rescoreOpenLeads(ctx, input.version);
      return { version: input.version, rescored };
    }),

  users: adminProcedure.query(({ ctx }) => listUsers(ctx.db)),
});
