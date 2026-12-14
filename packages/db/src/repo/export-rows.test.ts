import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { activity, exportLog, needSignal } from '../schema';
import { createTestDb, insertCompanyLead, insertContact, insertUser, resetData } from '../testing';
import { exportSourceRows, insertExportLog } from './export-rows';
import { addSuppression } from './suppression';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const SORT = { key: 'conversion', dir: 'desc' } as const;

describe('exportSourceRows', () => {
  it('returns IN and US rows with needs, contacts, activity and filters/sort applied', async () => {
    const a = await insertCompanyLead(db, 'IN', {
      company: { name: 'स्माइल डेंटल क्लिनिक', nameSource: 'manual' },
      lead: { grade: 'A', conversionScore: 90 },
      campaign: true,
    });
    const b = await insertCompanyLead(db, 'US', { lead: { grade: 'C', conversionScore: 40 } });
    await insertContact(db, { companyId: a.company.id, email: 'info@dant.example' });
    await db.insert(needSignal).values({
      leadId: a.lead.id,
      service: 'website',
      evidence: 'No site',
      confidence: 0.9,
      source: 'rule',
    });
    await db.insert(activity).values({
      leadId: a.lead.id,
      actor: 'system',
      type: 'lead.created',
      payload: { summary: 'Created' },
    });

    const all = await exportSourceRows(db, { page: 'leads', filters: {}, sort: SORT });
    expect(all.map((r) => r.leadId)).toEqual([a.lead.id, b.lead.id]);
    const r = all[0]!;
    expect(r.placeId).toBe(a.company.placeId);
    expect(r.company.nameSource).toBe('manual');
    expect(r.company.country).toBe('IN');
    expect(r.needs).toEqual([{ service: 'website', evidence: 'No site', confidence: 0.9 }]);
    expect(r.contacts[0]).toMatchObject({ email: 'info@dant.example', suppressed: false });
    expect(r.campaignName).toBe(a.campaign!.name);
    expect(r.activity[0]).toMatchObject({ type: 'lead.created', summary: 'Created' });

    const us = await exportSourceRows(db, {
      page: 'leads',
      filters: { country: ['US'] },
      sort: SORT,
    });
    expect(us.map((x) => x.leadId)).toEqual([b.lead.id]);
  });

  it('marks suppressed contacts (email and domain) and scopes lead/campaign pages', async () => {
    const a = await insertCompanyLead(db, 'US', { campaign: true });
    const b = await insertCompanyLead(db, 'US');
    await insertContact(db, { companyId: a.company.id, email: 'x@gone.example' });
    await insertContact(db, { companyId: b.company.id, email: 'y@fine.example' });
    await addSuppression(db, { domain: 'gone.example', reason: 'manual' });
    const rows = await exportSourceRows(db, { page: 'leads', filters: {}, sort: SORT });
    const byId = new Map(rows.map((r) => [r.leadId, r]));
    expect(byId.get(a.lead.id)!.contacts[0]!.suppressed).toBe(true);
    expect(byId.get(b.lead.id)!.contacts[0]!.suppressed).toBe(false);

    const one = await exportSourceRows(db, {
      page: 'lead',
      leadId: b.lead.id,
      filters: {},
      sort: SORT,
    });
    expect(one.map((r) => r.leadId)).toEqual([b.lead.id]);
    const camp = await exportSourceRows(db, {
      page: 'campaign',
      campaignId: a.campaign!.id,
      filters: {},
      sort: SORT,
    });
    expect(camp.map((r) => r.leadId)).toEqual([a.lead.id]);
  });

  it('honours limit', async () => {
    await insertCompanyLead(db, 'IN');
    await insertCompanyLead(db, 'IN');
    const rows = await exportSourceRows(db, { page: 'leads', filters: {}, sort: SORT, limit: 1 });
    expect(rows).toHaveLength(1);
  });
});

describe('insertExportLog', () => {
  it('stores the export and returns its id', async () => {
    const u = await insertUser(db, 'sales');
    const id = await insertExportLog(db, {
      userId: u.id,
      format: 'csv',
      page: 'leads',
      filters: { country: ['IN'] },
      columns: ['grade'],
      rowCount: 3,
      fileName: 'leadgen-leads-x.csv',
      filePath: '/tmp/x.csv',
      encrypted: false,
      crmPreset: null,
    });
    const [row] = await db.select().from(exportLog);
    expect(row).toMatchObject({ id, rowCount: 3, columns: ['grade'], deletedAt: null });
  });
});
