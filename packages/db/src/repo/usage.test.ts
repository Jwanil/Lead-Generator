import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { BudgetExceededError, type ApiBudgets } from '@leadgen/core/usage';
import { apiUsage } from '../schema';
import { createTestDb } from '../test-helpers';
import { insertCampaign, resetData } from '../testing';
import { DbUsageTracker, usageSince } from './usage';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const NOW = new Date('2026-06-15T10:00:00Z'); // 15:30 in Asia/Kolkata
const tracker = (budgets: ApiBudgets, timeZone = 'UTC', now = NOW) =>
  new DbUsageTracker(db, { now: () => now, timeZone, budgets: async () => budgets });
const cap = (
  dailyUnits: number | null,
  monthlyUnits: number | null,
  monthlyUsd: number | null,
) => ({
  dailyUnits,
  monthlyUnits,
  monthlyUsd,
});

describe('DbUsageTracker', () => {
  it('blocks when the daily cap is reached and ignores yesterday (Asia/Kolkata)', async () => {
    const t = tracker({ 'google_places:details': cap(2, null, null) }, 'Asia/Kolkata');
    // 2026-06-14 20:00 UTC is 01:30 on the 15th in Kolkata (today); 18:00 UTC on the 14th is 23:30 (yesterday).
    await db.insert(apiUsage).values([
      {
        provider: 'google_places',
        endpoint: 'details',
        units: 1,
        at: new Date('2026-06-14T18:00:00Z'),
      },
      {
        provider: 'google_places',
        endpoint: 'details',
        units: 1,
        at: new Date('2026-06-14T18:10:00Z'),
      },
    ]);
    await expect(t.assertWithinBudget('google_places', 'details')).resolves.toBeUndefined();
    await t.record({ provider: 'google_places', endpoint: 'details', units: 1, costUsd: 0.02 });
    await t.record({ provider: 'google_places', endpoint: 'details', units: 1, costUsd: 0.02 });
    const err = await t.assertWithinBudget('google_places', 'details').catch((e) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(err.window).toBe('day');
  });

  it('enforces a monthly USD cap', async () => {
    const t = tracker({ claude_api: cap(null, null, 1) });
    await t.record({ provider: 'claude_api', endpoint: 'draft', units: 1, costUsd: 0.99 });
    await expect(t.assertWithinBudget('claude_api', 'draft')).resolves.toBeUndefined();
    await t.record({ provider: 'claude_api', endpoint: 'draft', units: 1, costUsd: 0.01 });
    const err = await t.assertWithinBudget('claude_api', 'draft').catch((e) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(err.window).toBe('month');
  });

  it('treats a key with no budget as unlimited', async () => {
    const t = tracker({});
    for (let i = 0; i < 3; i++)
      await t.record({ provider: 'brave', endpoint: 'web', units: 1000, costUsd: 5 });
    await expect(t.assertWithinBudget('brave', 'web')).resolves.toBeUndefined();
  });

  it('checks provider:endpoint and provider keys, endpoint key first', async () => {
    const t = tracker({
      'gemini:grounded': cap(5, null, null),
      gemini: cap(2, null, null),
    });
    await t.record({ provider: 'gemini', endpoint: 'other', units: 2, costUsd: 0 });
    const err = await t.assertWithinBudget('gemini', 'grounded').catch((e) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(err.key).toBe('gemini'); // endpoint key (5) allows, provider key (2) blocks
    const t2 = tracker({ 'gemini:grounded': cap(1, null, null), gemini: cap(100, null, null) });
    await t2.record({ provider: 'gemini', endpoint: 'grounded', units: 1, costUsd: 0 });
    const err2 = await t2.assertWithinBudget('gemini', 'grounded').catch((e) => e);
    expect(err2.key).toBe('gemini:grounded');
  });

  it('records campaign_id', async () => {
    const c = await insertCampaign(db, { country: 'US' });
    await tracker({}).record({
      provider: 'brave',
      endpoint: 'web',
      units: 1,
      costUsd: 0.005,
      campaignId: c.id,
    });
    const rows = await db.select().from(apiUsage);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.campaignId).toBe(c.id);
  });

  it('reads default budgets from app_setting when none are injected', async () => {
    const t = new DbUsageTracker(db, { now: () => NOW, timeZone: 'UTC' });
    await expect(t.assertWithinBudget('google_places', 'details')).resolves.toBeUndefined();
  });

  it('usageSince sums by provider and endpoint', async () => {
    const t = tracker({});
    await t.record({ provider: 'brave', endpoint: 'web', units: 2, costUsd: 0.01 });
    await t.record({ provider: 'brave', endpoint: 'web', units: 3, costUsd: 0.015 });
    const rows = await usageSince(db, new Date('2026-06-01T00:00:00Z'));
    expect(rows).toEqual([{ provider: 'brave', endpoint: 'web', units: 5, costUsd: 0.025 }]);
    expect(await usageSince(db, new Date('2026-06-16T00:00:00Z'))).toEqual([]);
  });
});
