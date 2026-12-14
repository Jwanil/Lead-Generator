import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { STARTER_CAMPAIGNS } from '@leadgen/core/campaigns';
import { createDb } from '@leadgen/db';
import {
  insertCampaign,
  insertCompany,
  insertLead,
  resetData,
  testDatabaseUrlFor,
} from '@leadgen/db/testing';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createDb(testDatabaseUrlFor(WEB_TEST_DB));
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const inCampaign = {
  name: 'IN dental clinics',
  country: 'in',
  industries: ['dental clinics'],
  locations: [{ city: 'Ahmedabad', region: 'Gujarat' }, { city: 'Pune' }],
};
const usCampaign = {
  name: 'US plumbers',
  country: 'US',
  industries: ['plumbers'],
  locations: [{ city: 'Austin', region: 'TX' }],
  radiusM: 8000,
};

describe('campaigns router', () => {
  it('a reviewer creates IN and US campaigns as drafts', async () => {
    const { caller } = await createTestCaller({ role: 'reviewer', db });
    const a = await caller.campaigns.create(inCampaign);
    const b = await caller.campaigns.create(usCampaign);
    const rows = await caller.campaigns.list();
    expect(rows.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
    expect(rows.find((r) => r.id === a.id)).toMatchObject({ country: 'IN', status: 'draft' });
    const got = await caller.campaigns.get({ id: b.id });
    expect(got).toMatchObject({ country: 'US', radiusM: 8000, industries: ['plumbers'] });
  });

  it('sales and viewer callers are FORBIDDEN from writes but can read', async () => {
    for (const role of ['sales', 'viewer'] as const) {
      const { caller } = await createTestCaller({ role, db });
      await expect(caller.campaigns.create(inCampaign)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await expect(caller.campaigns.list()).resolves.toEqual([]);
    }
  });

  it('rejects an empty industries list', async () => {
    const { caller } = await createTestCaller({ role: 'reviewer', db });
    await expect(caller.campaigns.create({ ...inCampaign, industries: [] })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('update edits the definition', async () => {
    const { caller } = await createTestCaller({ role: 'reviewer', db });
    const { id } = await caller.campaigns.create(inCampaign);
    await caller.campaigns.update({
      id,
      ...inCampaign,
      name: 'Renamed campaign',
      dailySendCap: 20,
    });
    expect(await caller.campaigns.get({ id })).toMatchObject({
      name: 'Renamed campaign',
      dailySendCap: 20,
    });
  });

  it('runDiscovery enqueues one discover job per minute', async () => {
    const { caller, enqueued, userId } = await createTestCaller({ role: 'reviewer', db });
    const { id } = await caller.campaigns.create(usCampaign);
    await caller.campaigns.runDiscovery({ id });
    await caller.campaigns.runDiscovery({ id });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      queue: 'discover',
      name: 'run',
      data: { campaignId: id, requestedBy: userId },
    });
    expect(enqueued[0]!.opts?.jobId).toMatch(new RegExp(`^discover\\.${id}\\.\\d{12}$`));
  });

  it('resume asks the worker for a send sweep; pause does not', async () => {
    const { caller, enqueued } = await createTestCaller({ role: 'reviewer', db });
    const { id } = await caller.campaigns.create(usCampaign);
    await caller.campaigns.pause({ id });
    expect(enqueued).toHaveLength(0);
    await caller.campaigns.resume({ id });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      queue: 'maintenance',
      name: 'send-sweep',
      data: { trigger: 'campaign_resumed' },
    });
    expect(enqueued[0]!.opts?.jobId).toMatch(/^send-sweep\.campaign_resumed\.\d+$/);
  });

  it('pause blocks runDiscovery; resume re-enables it; archive blocks too', async () => {
    const { caller, enqueued } = await createTestCaller({ role: 'reviewer', db });
    const { id } = await caller.campaigns.create(usCampaign);
    await caller.campaigns.pause({ id });
    expect((await caller.campaigns.get({ id }))?.status).toBe('paused');
    await expect(caller.campaigns.runDiscovery({ id })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await caller.campaigns.resume({ id });
    expect((await caller.campaigns.get({ id }))?.status).toBe('active');
    await caller.campaigns.runDiscovery({ id });
    expect(enqueued.filter((j) => j.queue === 'discover')).toHaveLength(1);
    await caller.campaigns.archive({ id });
    expect((await caller.campaigns.get({ id }))?.status).toBe('archived');
    await expect(caller.campaigns.runDiscovery({ id })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('unknown campaign is NOT_FOUND', async () => {
    const { caller } = await createTestCaller({ role: 'reviewer', db });
    const id = '00000000-0000-4000-8000-000000000000';
    await expect(caller.campaigns.get({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(caller.campaigns.pause({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('list yield: contacted counts leads at or beyond contacted', async () => {
    const { caller } = await createTestCaller({ role: 'viewer', db });
    const c = await insertCampaign(db, { country: 'IN' });
    for (const l of [
      { grade: 'A', stage: 'contacted' },
      { grade: 'C', stage: 'replied' },
      { grade: 'C', stage: 'new' },
    ] as const) {
      const co = await insertCompany(db, 'IN');
      await insertLead(db, { companyId: co.id, campaignId: c.id, ...l });
    }
    const row = (await caller.campaigns.list()).find((r) => r.id === c.id)!;
    expect(row.yield).toMatchObject({ leads: 3, gradeA: 1, contacted: 2, replied: 1 });
  });

  it('starterTemplates returns the 14 starter campaigns (9 IN, 5 US)', async () => {
    const { caller } = await createTestCaller({ role: 'viewer', db });
    const t = await caller.campaigns.starterTemplates();
    expect(t).toHaveLength(STARTER_CAMPAIGNS.length);
    expect(t).toHaveLength(14);
    expect(t.filter((x) => x.country === 'IN')).toHaveLength(9);
    expect(t.filter((x) => x.country === 'US')).toHaveLength(5);
  });
});
