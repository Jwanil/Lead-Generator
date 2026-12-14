import { describe, expect, it } from 'vitest';
import {
  BudgetExceededError,
  DEFAULT_API_BUDGETS,
  MemoryUsageTracker,
  estimateCostUsd,
} from './index';

describe('estimateCostUsd', () => {
  it('uses the provider:endpoint unit price, then the provider price', () => {
    expect(estimateCostUsd('google_places', 'details', 2)).toBeCloseTo(0.04);
    expect(estimateCostUsd('google_places', 'searchText', 1)).toBe(0);
    expect(estimateCostUsd('brave', 'web', 10)).toBeCloseTo(0.05);
    expect(estimateCostUsd('claude_code', 'draft', 1)).toBe(0);
    expect(estimateCostUsd('slack', 'webhook', 5)).toBe(0);
  });

  it('prices Claude API tokens per million', () => {
    const cost = estimateCostUsd('claude_api', 'draft', 1, {
      model: 'claude-sonnet-5-5',
      input: 1_000_000,
      output: 100_000,
    });
    expect(cost).toBeCloseTo(2 + 1);
    expect(
      estimateCostUsd('claude_api', 'classify_reply', 1, {
        model: 'claude-haiku-5-5',
        input: 2_000_000,
        output: 0,
      }),
    ).toBeCloseTo(0.2);
  });
});

describe('MemoryUsageTracker', () => {
  const at = new Date('2026-12-14T05:30:00Z');

  it('throws BudgetExceededError(day) once the daily cap would be passed', async () => {
    const t = new MemoryUsageTracker(
      { 'google_places:details': { dailyUnits: 2, monthlyUnits: null, monthlyUsd: null } },
      () => at,
    );
    await t.assertWithinBudget('google_places', 'details');
    await t.record({ provider: 'google_places', endpoint: 'details', units: 1, costUsd: 0.02 });
    await t.record({ provider: 'google_places', endpoint: 'details', units: 1, costUsd: 0.02 });
    const err = await t.assertWithinBudget('google_places', 'details').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(err).toMatchObject({
      provider: 'google_places',
      endpoint: 'details',
      window: 'day',
      key: 'google_places:details',
    });
    // Another endpoint of the same provider has no budget here.
    await t.assertWithinBudget('google_places', 'reviews');
  });

  it('checks a provider-level key across endpoints and a monthly USD cap', async () => {
    const t = new MemoryUsageTracker(
      { claude_api: { dailyUnits: null, monthlyUnits: null, monthlyUsd: 1 } },
      () => at,
    );
    await t.record({ provider: 'claude_api', endpoint: 'draft', units: 1, costUsd: 0.99 });
    await t.assertWithinBudget('claude_api', 'classify_reply');
    await t.record({ provider: 'claude_api', endpoint: 'draft', units: 1, costUsd: 0.01 });
    await expect(t.assertWithinBudget('claude_api', 'draft')).rejects.toMatchObject({
      window: 'month',
      key: 'claude_api',
    });
  });

  it('a daily cap of 0 blocks the first call; unknown keys are unlimited', async () => {
    const t = new MemoryUsageTracker(
      { brave: { dailyUnits: 0, monthlyUnits: null, monthlyUsd: null } },
      () => at,
    );
    await expect(t.assertWithinBudget('brave', 'web')).rejects.toBeInstanceOf(BudgetExceededError);
    await t.assertWithinBudget('pagespeed', 'run', 10_000);
  });

  it('defaults to DEFAULT_API_BUDGETS', () => {
    expect(new MemoryUsageTracker().budgets).toBe(DEFAULT_API_BUDGETS);
    expect(DEFAULT_API_BUDGETS['google_places:details']).toEqual({
      dailyUnits: 40,
      monthlyUnits: 950,
      monthlyUsd: null,
    });
  });
});
