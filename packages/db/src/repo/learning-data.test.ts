import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { ConversionFeatures } from '@leadgen/core/scoring';
import { rulesConversion, type TrainedModel } from '@leadgen/core/learning';
import { createTestDb } from '../test-helpers';
import { insertCompanyLead, insertUser, resetData, type Preset } from '../testing';
import { conversionModel, lead, scoreEvent } from '../schema';
import { closedLeadCount, closedLeadRows, saveModel } from './learning-data';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const FEATURES: ConversionFeatures = {
  fit: 70,
  engagement: 40,
  hasReply: 1,
  needMax: 0.8,
  needCount: 3,
  reach: 0.9,
  maturity: 30,
  cityTier: 1,
  countryIN: 1,
  sequenceExhausted: 0,
};

async function closed(
  preset: Preset,
  l: Partial<typeof lead.$inferInsert>,
  o: { features?: unknown; conversion?: number | null } = {},
) {
  const r = await insertCompanyLead(db, preset, {
    lead: {
      conversionScore: o.conversion === undefined ? 40 : o.conversion,
      scoreExplanation: { features: o.features === undefined ? FEATURES : o.features },
      ...l,
    },
  });
  return r.lead;
}

const model = (c = 0.1): TrainedModel => ({
  features: ['fit', 'engagement'],
  coefficients: { fit: c, engagement: 0.01 },
  intercept: -3,
});
const save = (status: 'active' | 'rejected', userId: string | null = null) =>
  saveModel(db, { status, model: model(), nTrain: 320, nHoldout: 80, metrics: { a: 1 }, userId });

describe('closedLeadRows', () => {
  it('returns won as 1 and lost as 0, for IN and US, with rulesProbability = rules conversion / 100', async () => {
    const w = await closed('IN', { stage: 'won' }, { conversion: 65 });
    const l = await closed('US', { stage: 'lost', lostReason: 'no_budget' }, { conversion: 20 });
    const rows = await closedLeadRows(db);
    expect(rows).toHaveLength(2);
    const byId = new Map(rows.map((r) => [r.leadId, r]));
    expect(byId.get(w.id)).toEqual({
      leadId: w.id,
      features: FEATURES,
      won: 1,
      rulesProbability: 0.51,
    });
    expect(byId.get(l.id)!.won).toBe(0);
    expect(byId.get(l.id)!.rulesProbability).toBe(0.51);
    expect(await closedLeadCount(db)).toBe(2);
  });

  it('excludes disqualified, open, unsubscribe/complaint losses and leads without features', async () => {
    await closed('IN', { stage: 'disqualified', disqualifiedReason: 'chain' });
    await closed('US', { stage: 'contacted' });
    await closed('IN', { stage: 'lost', lostReason: 'unsubscribed' });
    await closed('US', { stage: 'lost', lostReason: 'complaint' });
    await closed('US', { stage: 'won' }, { features: null });
    await closed('IN', { stage: 'won' }, { features: { fit: 1 } });
    const kept = await closed('IN', { stage: 'lost', lostReason: null });
    const rows = await closedLeadRows(db);
    expect(rows.map((r) => r.leadId)).toEqual([kept.id]);
    expect(await closedLeadCount(db)).toBe(1);
  });

  it('recomputes the rules conversion from the saved features, ignoring stored scores', async () => {
    // hasReply 1: round(0.35 * 70 + 0.65 * 40) = 51 whatever the stored scores say.
    const l = await closed('IN', { stage: 'won' }, { conversion: 90 });
    await db.insert(scoreEvent).values([
      {
        leadId: l.id,
        fit: 1,
        conversion: 30,
        grade: 'B',
        reasons: [],
        scoringVersion: 'v',
        trigger: 'manual',
        modelVersion: null,
      },
      {
        leadId: l.id,
        fit: 1,
        conversion: 90,
        grade: 'A',
        reasons: [],
        scoringVersion: 'v',
        trigger: 'manual',
        modelVersion: '2',
      },
    ]);
    const rows = await closedLeadRows(db);
    expect(rows[0]!.rulesProbability).toBe(rulesConversion(FEATURES, 15) / 100);
    expect(rows[0]!.rulesProbability).toBe(0.51);
  });

  it('uses the same rules baseline when the lead has only a model-version score event', async () => {
    const l = await closed('US', { stage: 'lost', lostReason: 'no_budget' }, { conversion: 97 });
    await db.insert(scoreEvent).values({
      leadId: l.id,
      fit: 1,
      conversion: 97,
      grade: 'A',
      reasons: [],
      scoringVersion: 'v',
      trigger: 'manual',
      modelVersion: '3',
    });
    const rows = await closedLeadRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.rulesProbability).toBe(0.51);
  });

  it('is not affected by a stale model-less score_event that predates the features', async () => {
    const l = await closed('IN', { stage: 'won' }, { conversion: 60 });
    await db.insert(scoreEvent).values({
      leadId: l.id,
      fit: 1,
      conversion: 5,
      grade: 'E',
      reasons: [],
      scoringVersion: 'v',
      trigger: 'manual',
      modelVersion: null,
      at: new Date('2020-01-01T00:00:00Z'),
    });
    expect((await closedLeadRows(db))[0]!.rulesProbability).toBe(0.51);
  });
});

describe('saveModel', () => {
  it('assigns version max+1 and demotes the previous active to candidate', async () => {
    const u = await insertUser(db);
    expect(await save('active', u.id)).toBe(1);
    expect(await save('active')).toBe(2);
    const rows = await db.select().from(conversionModel).orderBy(conversionModel.version);
    expect(rows.map((r) => [r.version, r.status])).toEqual([
      [1, 'candidate'],
      [2, 'active'],
    ]);
    expect(rows[0]!.createdBy).toBe(u.id);
    expect(rows[1]!.coefficients).toEqual({ fit: 0.1, engagement: 0.01 });
    expect(rows[1]!.intercept).toBe(-3);
    expect(rows[1]!.nTrain).toBe(320);
    expect(rows[1]!.nHoldout).toBe(80);
    expect(rows[1]!.metrics).toEqual({ a: 1 });
  });

  it('a rejected model leaves the active one alone', async () => {
    await save('active');
    expect(await save('rejected')).toBe(2);
    const rows = await db.select().from(conversionModel).orderBy(conversionModel.version);
    expect(rows.map((r) => r.status)).toEqual(['active', 'rejected']);
    void eq;
  });
});
