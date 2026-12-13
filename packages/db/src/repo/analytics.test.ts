import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { activity, apiUsage, meeting } from '../schema';
import { createTestDb } from '../test-helpers';
import {
  insertCompanyLead,
  insertContact,
  insertMailbox,
  insertMessage,
  resetData,
  type Preset,
} from '../testing';
import {
  campaignYield,
  deliverabilityStats,
  funnel,
  gradeDistribution,
  needBreakdown,
  overviewKpis,
  repliesToday,
  spendVsBudget,
} from './analytics';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const from = new Date('2026-06-01T00:00:00Z');
const to = new Date('2026-07-01T00:00:00Z');
const inPeriod = new Date('2026-06-10T10:00:00Z');
const period = { from, to };

async function seedMarket(preset: Preset, o: { discovered: number; replied: number }) {
  const campaignId: { id: string | null } = { id: null };
  let first = true;
  const leads = [];
  for (let i = 0; i < o.discovered; i++) {
    const r = await insertCompanyLead(db, preset, {
      campaign: first,
      lead: { createdAt: inPeriod, ...(campaignId.id ? { campaignId: campaignId.id } : {}) },
    });
    if (first) campaignId.id = r.campaign!.id;
    first = false;
    leads.push(r.lead);
  }
  // Every lead is contacted in the period; the first `replied` leads reply.
  for (const [i, l] of leads.entries()) {
    await insertMessage(db, { leadId: l.id, direction: 'out', sentAt: inPeriod });
    if (i < o.replied) {
      await insertMessage(db, {
        leadId: l.id,
        direction: 'in',
        receivedAt: inPeriod,
        classification: { intent: i === 0 ? 'interested' : 'not_interested' },
      });
    }
  }
  await insertMessage(db, {
    leadId: leads[0]!.id,
    direction: 'in',
    isAutoReply: true,
    classification: { intent: 'auto_reply' },
  });
  await db.insert(meeting).values({
    leadId: leads[0]!.id,
    startsAt: inPeriod,
    source: 'manual',
    createdAt: inPeriod,
  });
  await db.insert(activity).values([
    {
      leadId: leads[0]!.id,
      actor: 'system',
      type: 'stage.changed',
      payload: { from: 'new', to: 'qualified' },
      at: inPeriod,
    },
    {
      leadId: leads[1]!.id,
      actor: 'system',
      type: 'stage.changed',
      payload: { from: 'meeting_booked', to: 'won' },
      at: inPeriod,
    },
  ]);
  await db.insert(apiUsage).values({
    provider: 'google_places',
    endpoint: 'details',
    costUsd: preset === 'IN' ? 2 : 4,
    at: inPeriod,
    campaignId: campaignId.id,
  });
  return leads;
}

describe('overviewKpis', () => {
  beforeEach(async () => {
    await seedMarket('IN', { discovered: 4, replied: 2 });
    await seedMarket('US', { discovered: 2, replied: 1 });
    // Outside the period: counted nowhere.
    await insertCompanyLead(db, 'IN', { lead: { createdAt: new Date('2026-05-01T00:00:00Z') } });
  });

  it('computes the IN KPIs', async () => {
    expect(await overviewKpis(db, { market: 'IN', ...period })).toEqual({
      discovered: 4,
      qualified: 1,
      contacted: 4,
      replied: 2,
      positiveReplied: 1,
      replyRate: 0.5,
      positiveReplyRate: 0.25,
      meetings: 1,
      won: 1,
      apiSpendUsd: 2,
      costPerLeadUsd: 0.5,
      costPerMeetingUsd: 2,
    });
  });

  it('computes the US KPIs', async () => {
    const k = await overviewKpis(db, { market: 'US', ...period });
    expect(k).toMatchObject({
      discovered: 2,
      contacted: 2,
      replied: 1,
      replyRate: 0.5,
      apiSpendUsd: 4,
      costPerLeadUsd: 2,
    });
  });

  it('adds both markets for ALL', async () => {
    const k = await overviewKpis(db, { market: 'ALL', ...period });
    expect(k).toMatchObject({
      discovered: 6,
      qualified: 2,
      contacted: 6,
      replied: 3,
      positiveReplied: 2,
      meetings: 2,
      won: 2,
      apiSpendUsd: 6,
    });
    expect(k.replyRate).toBeCloseTo(0.5);
    expect(k.costPerMeetingUsd).toBe(3);
  });

  it('returns null rates and costs when there is nothing to divide by', async () => {
    const k = await overviewKpis(db, {
      market: 'ALL',
      from: new Date('2020-01-01T00:00:00Z'),
      to: new Date('2020-02-01T00:00:00Z'),
    });
    expect(k).toMatchObject({
      discovered: 0,
      contacted: 0,
      replyRate: null,
      positiveReplyRate: null,
      costPerLeadUsd: null,
      costPerMeetingUsd: null,
    });
  });
});

describe('breakdowns', () => {
  it('funnel, grades, campaign yield and needs follow the market', async () => {
    const a = await insertCompanyLead(db, 'IN', {
      campaign: true,
      lead: { grade: 'A', stage: 'contacted' },
    });
    await insertCompanyLead(db, 'US', { lead: { grade: 'C', stage: 'new' } });
    const { needSignal } = await import('../schema');
    await db.insert(needSignal).values({
      leadId: a.lead.id,
      service: 'website',
      evidence: 'no site',
      confidence: 0.9,
      source: 'rule',
    });
    await insertMessage(db, { leadId: a.lead.id, direction: 'out' });

    const f = await funnel(db, 'IN');
    expect(f.find((s) => s.stage === 'contacted')?.count).toBe(1);
    expect(f.find((s) => s.stage === 'new')?.count).toBe(0);
    expect((await funnel(db, 'ALL')).find((s) => s.stage === 'new')?.count).toBe(1);

    expect((await gradeDistribution(db, 'IN')).find((g) => g.grade === 'A')?.count).toBe(1);
    expect((await gradeDistribution(db, 'US')).find((g) => g.grade === 'A')?.count).toBe(0);

    const y = await campaignYield(db, 'IN');
    expect(y).toHaveLength(1);
    expect(y[0]).toMatchObject({
      country: 'IN',
      yield: { leads: 1, gradeA: 1, gradeB: 0, contacted: 1 },
    });
    expect(await campaignYield(db, 'US')).toHaveLength(0);

    expect(await needBreakdown(db, 'IN')).toEqual([{ service: 'website', count: 1 }]);
    expect(await needBreakdown(db, 'US')).toEqual([]);
  });
});

describe('repliesToday', () => {
  it('counts inbound replies since local midnight', async () => {
    const { lead } = await insertCompanyLead(db, 'IN');
    // 2026-06-15 10:00Z is 15:30 in Kolkata; local day started 2026-06-14T18:30Z.
    const now = new Date('2026-06-15T10:00:00Z');
    await insertMessage(db, {
      leadId: lead.id,
      direction: 'in',
      receivedAt: new Date('2026-06-14T19:00:00Z'),
    });
    await insertMessage(db, {
      leadId: lead.id,
      direction: 'in',
      receivedAt: new Date('2026-06-14T18:00:00Z'),
    });
    await insertMessage(db, {
      leadId: lead.id,
      direction: 'in',
      receivedAt: new Date('2026-06-15T01:00:00Z'),
      isBounce: true,
    });
    expect(await repliesToday(db, now, 'Asia/Kolkata')).toBe(1);
  });
});

describe('spendVsBudget', () => {
  it('reports month-to-date usage against each configured budget', async () => {
    await db.insert(apiUsage).values([
      { provider: 'brave', endpoint: 'search', units: 5, costUsd: 0.1, at: inPeriod },
      { provider: 'brave', endpoint: 'search', units: 3, costUsd: 0.1, at: new Date('2026-05-30') },
    ]);
    const rows = await spendVsBudget(db, new Date('2026-06-15T10:00:00Z'));
    const brave = rows.find((r) => r.key === 'brave');
    expect(brave).toMatchObject({ usedUnits: 5, usedUsd: 0.1 });
    expect(brave?.budget.monthlyUnits).toBe(1800);
  });
});

describe('deliverabilityStats', () => {
  it('computes bounce and complaint rates per mailbox over the window', async () => {
    await insertMailbox(db, { id: 'zz', country: 'US' });
    const { lead } = await insertCompanyLead(db, 'US');
    await insertContact(db, { companyId: lead.companyId });
    const now = new Date('2026-06-15T10:00:00Z');
    const recent = new Date('2026-06-12T10:00:00Z');
    for (let i = 0; i < 40; i++) {
      await insertMessage(db, {
        leadId: lead.id,
        direction: 'out',
        mailboxId: 'zz',
        sentAt: recent,
      });
    }
    for (let i = 0; i < 2; i++) {
      await insertMessage(db, {
        leadId: lead.id,
        direction: 'in',
        mailboxId: 'zz',
        receivedAt: recent,
        isBounce: true,
        bounceType: 'hard',
      });
    }
    await insertMessage(db, {
      leadId: lead.id,
      direction: 'in',
      mailboxId: 'zz',
      receivedAt: recent,
      isBounce: true,
      bounceType: 'soft',
    });
    const stats = await deliverabilityStats(db, { now, days: 7 });
    expect(stats.find((s) => s.mailboxId === 'zz')).toEqual({
      mailboxId: 'zz',
      sends: 40,
      hardBounces: 2,
      complaints: 0,
      bounceRate: 0.05,
      complaintRate: 0,
    });
    const idle = stats.find((s) => s.mailboxId === 'in');
    expect(idle).toMatchObject({ sends: 0, bounceRate: null, complaintRate: null });
  });
});
