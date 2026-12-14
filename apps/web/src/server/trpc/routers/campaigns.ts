import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { STARTER_CAMPAIGNS } from '@leadgen/core/campaigns';
import { NEED_SERVICES } from '@leadgen/core/domain';
import {
  createCampaign,
  getCampaign,
  listCampaigns,
  setCampaignStatus,
  updateCampaign,
} from '@leadgen/db/repo/campaigns-admin';
import { protectedProcedure, reviewerProcedure, router } from '../init';
import { requestSendSweep } from '../../send-sweep';

export const campaignInput = z.object({
  name: z.string().min(3).max(120),
  country: z.string().length(2).toUpperCase(),
  industries: z.array(z.string().min(2)).min(1).max(10),
  placeTypes: z.array(z.string()).max(10).default([]),
  locations: z
    .array(
      z.object({
        city: z.string().min(2),
        region: z.string().optional(),
        radiusM: z.number().int().min(500).max(50_000).optional(),
      }),
    )
    .min(1)
    .max(10),
  radiusM: z.number().int().min(500).max(50_000).nullable().default(null),
  servicesFocus: z.array(z.enum(NEED_SERVICES)).default([]),
  dailySendCap: z.number().int().min(1).max(500).nullable().default(null),
});

const idInput = z.object({ id: z.string().uuid() });

/** UTC minute stamp, YYYYMMDDHHmm: the same campaign is queued at most once per minute. */
function minuteStamp(d: Date): string {
  return d.toISOString().slice(0, 16).replace(/[-T:]/g, '');
}

async function requireCampaign(db: Parameters<typeof getCampaign>[0], id: string) {
  const c = await getCampaign(db, id);
  if (!c) throw new TRPCError({ code: 'NOT_FOUND' });
  return c;
}

export const campaignsRouter = router({
  list: protectedProcedure.query(({ ctx }) => listCampaigns(ctx.db)),
  get: protectedProcedure
    .input(idInput)
    .query(({ ctx, input }) => requireCampaign(ctx.db, input.id)),
  starterTemplates: protectedProcedure.query(() => STARTER_CAMPAIGNS.map((c) => ({ ...c }))),
  create: reviewerProcedure.input(campaignInput).mutation(async ({ ctx, input }) => {
    const id = await createCampaign(ctx.db, input, ctx.session.userId);
    return { id };
  }),
  update: reviewerProcedure
    .input(campaignInput.extend({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...rest } = input;
      if (!(await updateCampaign(ctx.db, id, rest))) throw new TRPCError({ code: 'NOT_FOUND' });
      return { id };
    }),
  runDiscovery: reviewerProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    const c = await requireCampaign(ctx.db, input.id);
    if (c.status === 'paused' || c.status === 'archived') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: `campaign_${c.status}` });
    }
    await ctx.enqueue(
      'discover',
      'run',
      { campaignId: c.id, requestedBy: ctx.session.userId },
      { jobId: `discover.${c.id}.${minuteStamp(new Date())}` },
    );
    return { queued: true };
  }),
  pause: reviewerProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    await requireCampaign(ctx.db, input.id);
    await setCampaignStatus(ctx.db, input.id, 'paused');
    return { status: 'paused' as const };
  }),
  resume: reviewerProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    await requireCampaign(ctx.db, input.id);
    await setCampaignStatus(ctx.db, input.id, 'active');
    await requestSendSweep(ctx, 'campaign_resumed');
    return { status: 'active' as const };
  }),
  archive: reviewerProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    await requireCampaign(ctx.db, input.id);
    await setCampaignStatus(ctx.db, input.id, 'archived');
    return { status: 'archived' as const };
  }),
});
