import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { TRPCError } from '@trpc/server';
import { createTestDb, insertCompanyLead, insertMessage, resetData } from '@leadgen/db/testing';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
afterAll(() => pool.end());
beforeEach(() => resetData(db));

const from = new Date(Date.now() - 86_400_000);
const to = new Date(Date.now() + 86_400_000);

describe('analytics router', () => {
  it('rejects a signed-out caller', async () => {
    const { caller } = await createTestCaller({ db, role: null });
    await expect(caller.analytics.overview({ market: 'ALL', from, to })).rejects.toBeInstanceOf(
      TRPCError,
    );
    await expect(caller.analytics.analytics({ market: 'ALL' })).rejects.toBeInstanceOf(TRPCError);
  });

  it('lets a viewer read the overview, split by market (IN and US)', async () => {
    const { caller } = await createTestCaller({ db, role: 'viewer' });
    const a = await insertCompanyLead(db, 'IN');
    await insertCompanyLead(db, 'IN');
    await insertCompanyLead(db, 'US');
    await insertMessage(db, { leadId: a.lead.id, direction: 'out' });

    const all = await caller.analytics.overview({ market: 'ALL', from, to });
    const india = await caller.analytics.overview({ market: 'IN', from, to });
    const us = await caller.analytics.overview({ market: 'US', from, to });
    expect([all.kpis.discovered, india.kpis.discovered, us.kpis.discovered]).toEqual([3, 2, 1]);
    expect(india.kpis.contacted).toBe(1);
    expect(us.kpis.contacted).toBe(0);
    expect(all.markets).toEqual(['IN', 'US']);
    expect(all.funnel.find((s) => s.stage === 'new')?.count).toBe(3);
    expect(all.deliverability.map((d) => d.mailboxId)).toEqual(['in', 'us']);
  });

  it('returns the analytics view with an IN vs US comparison', async () => {
    const { caller } = await createTestCaller({ db });
    await insertCompanyLead(db, 'IN', { campaign: true });
    await insertCompanyLead(db, 'US', { campaign: true });
    const r = await caller.analytics.analytics({ market: 'ALL' });
    expect(r.campaigns).toHaveLength(2);
    expect(r.comparison.IN.discovered).toBe(1);
    expect(r.comparison.US.discovered).toBe(1);
  });

  it('rejects an invalid market', async () => {
    const { caller } = await createTestCaller({ db });
    await expect(caller.analytics.analytics({ market: 'india' })).rejects.toBeInstanceOf(TRPCError);
  });
});
