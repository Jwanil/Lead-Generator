import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { campaign } from '../schema';
import {
  createTestDb,
  insertCompany,
  insertCompanyLead,
  insertLead,
  insertUser,
  resetData,
} from '../testing';
import { createCampaign, getCampaign, listCampaigns, setCampaignStatus } from './campaigns-admin';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const input = {
  name: 'IN dental clinics',
  country: 'IN',
  industries: ['dental clinics'],
  placeTypes: [],
  locations: [{ city: 'Ahmedabad', region: 'Gujarat' }],
  radiusM: null,
  servicesFocus: [],
  dailySendCap: null,
};

describe('campaigns-admin', () => {
  it('createCampaign inserts a draft owned by the user', async () => {
    const u = await insertUser(db, 'reviewer');
    const id = await createCampaign(db, input, u.id);
    const [row] = await db.select().from(campaign).where(eq(campaign.id, id));
    expect(row).toMatchObject({ status: 'draft', createdBy: u.id, country: 'IN' });
    expect((await getCampaign(db, id))?.name).toBe('IN dental clinics');
    expect(await getCampaign(db, '00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('setCampaignStatus updates the status', async () => {
    const u = await insertUser(db, 'reviewer');
    const id = await createCampaign(db, input, u.id);
    await setCampaignStatus(db, id, 'paused');
    expect((await getCampaign(db, id))?.status).toBe('paused');
    await setCampaignStatus(db, id, 'archived');
    expect((await getCampaign(db, id))?.status).toBe('archived');
  });

  it('listCampaigns counts yield per campaign; contacted means at or beyond contacted', async () => {
    const u = await insertUser(db, 'reviewer');
    const id = await createCampaign(db, input, u.id);
    const empty = await createCampaign(db, { ...input, name: 'US plumbers', country: 'US' }, u.id);
    for (const l of [
      { grade: 'A', stage: 'contacted' },
      { grade: 'B', stage: 'replied' },
      { grade: 'C', stage: 'new' },
    ] as const) {
      const co = await insertCompany(db, 'IN');
      await insertLead(db, { companyId: co.id, campaignId: id, ...l });
    }
    const other = await insertCompanyLead(db, 'US', { campaign: true });
    expect(other.campaign).not.toBeNull();

    const rows = await listCampaigns(db);
    const r = rows.find((x) => x.id === id)!;
    expect(r.yield).toEqual({
      leads: 3,
      gradeA: 1,
      gradeB: 1,
      qualified: 2,
      contacted: 2,
      replied: 1,
      meetings: 0,
      won: 0,
    });
    expect(rows.find((x) => x.id === empty)!.yield.leads).toBe(0);
    expect(r.lastDiscovery).toBeNull();
  });
});
