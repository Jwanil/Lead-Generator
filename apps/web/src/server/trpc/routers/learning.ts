import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { abSummary, MIN_CLOSED_LEADS } from '@leadgen/core/learning';
import { closedLeadCount } from '@leadgen/db/repo/learning-data';
import {
  armStats,
  experimentByKey,
  insertExperiment,
  listExperiments,
  listModels,
  listWeeklyReports,
  runningExperimentFor,
  stopExperimentByKey,
} from '@leadgen/db/repo/learning-reports';
import { loadPrompt } from '@leadgen/prompts';
import type { Context } from '../context';
import { adminProcedure, protectedProcedure, router } from '../init';

type PromptName = 'draft';
const ARM = /^(draft)\.v(\d+)$/;

async function reportFor(ctx: Context, e: { key: string; arms: string[] }) {
  const stats = await armStats(ctx.db, e.key, new Date());
  const arms = e.arms.map(
    (arm) => stats.find((s) => s.arm === arm) ?? { arm, sends: 0, replies: 0, positiveReplies: 0 },
  );
  return abSummary(arms);
}

export const learningRouter = router({
  /** Every experiment with its live per-arm reply rates (95% Wilson intervals). */
  experiments: protectedProcedure.query(async ({ ctx }) => {
    const rows = await listExperiments(ctx.db);
    return Promise.all(
      rows.map(async (e) => ({
        key: e.key,
        promptName: e.promptName,
        status: e.status,
        startedAt: e.startedAt,
        stoppedAt: e.stoppedAt,
        report: await reportFor(ctx, e),
      })),
    );
  }),

  abReport: protectedProcedure
    .input(z.object({ key: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const e = await experimentByKey(ctx.db, input.key);
      if (!e) throw new TRPCError({ code: 'NOT_FOUND' });
      return { key: e.key, status: e.status, report: await reportFor(ctx, e) };
    }),

  /** Stored weekly reports, newest first; `kind` matches by prefix (ab_report, rejection_summary). */
  weeklyReports: protectedProcedure
    .input(
      z
        .object({
          kind: z.string().min(1).optional(),
          limit: z.number().int().min(1).max(52).default(12),
        })
        .default({ limit: 12 }),
    )
    .query(({ ctx, input }) => listWeeklyReports(ctx.db, input)),

  models: protectedProcedure.query(({ ctx }) => listModels(ctx.db)),

  trainingStatus: protectedProcedure.query(async ({ ctx }) => {
    const [closed, models] = await Promise.all([closedLeadCount(ctx.db), listModels(ctx.db)]);
    const active = models.find((m) => m.status === 'active');
    return {
      closed,
      needed: MIN_CLOSED_LEADS,
      activeModel: active ? { version: active.version, metrics: active.metrics } : null,
    };
  }),

  startExperiment: adminProcedure
    .input(
      z.object({
        key: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
        arms: z.array(z.string().regex(ARM)).min(2).max(4),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (new Set(input.arms).size !== input.arms.length) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'duplicate arms' });
      }
      const names = new Set(input.arms.map((a) => ARM.exec(a)![1]));
      if (names.size !== 1) throw new TRPCError({ code: 'BAD_REQUEST', message: 'mixed prompts' });
      const promptName = [...names][0] as PromptName;
      for (const arm of input.arms) {
        try {
          loadPrompt(promptName, Number(ARM.exec(arm)![2]));
        } catch {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `unknown prompt ${arm}` });
        }
      }
      if (await runningExperimentFor(ctx.db, promptName)) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: `${promptName} already has a running experiment`,
        });
      }
      if (await experimentByKey(ctx.db, input.key)) {
        throw new TRPCError({ code: 'CONFLICT', message: 'experiment key already used' });
      }
      await insertExperiment(ctx.db, {
        key: input.key,
        promptName,
        arms: input.arms,
        userId: ctx.session.userId,
      });
      return { key: input.key };
    }),

  stopExperiment: adminProcedure
    .input(z.object({ key: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const e = await experimentByKey(ctx.db, input.key);
      if (!e) throw new TRPCError({ code: 'NOT_FOUND' });
      if (!(await stopExperimentByKey(ctx.db, input.key, new Date()))) {
        throw new TRPCError({ code: 'CONFLICT', message: 'experiment is not running' });
      }
      return { key: input.key };
    }),
});
