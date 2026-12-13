import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../test-helpers';
import { insertCompanyLead, resetData } from '../testing';
import { company, lead, needSignal } from '../schema';
import { loadNeedsTarget, saveNeeds, type LeadAnalysis } from './needs';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const analysis: LeadAnalysis = {
  bestAngle: 'x',
  digitalMaturity: 2,
  businessSizeEstimate: 'small',
  doNotContactReason: null,
  dropped: [],
  llm: 'ok',
  model: 'm',
  provider: 'fake',
  promptVersion: 'analyze-needs.v1',
  analyzedAt: '2026-12-14T00:00:00.000Z',
};

describe('needs repo', () => {
  it('returns null for an unknown lead', async () => {
    expect(await loadNeedsTarget(db, '00000000-0000-0000-0000-000000000000')).toBeNull();
  });

  it('loads the target with campaign place types and no audit', async () => {
    const r = await insertCompanyLead(db, 'US', { campaign: true });
    const t = (await loadNeedsTarget(db, r.lead.id))!;
    expect(t).toMatchObject({
      leadId: r.lead.id,
      companyId: r.company.id,
      country: 'US',
      audit: null,
    });
    expect(t.placeId).toBe(r.company.placeId);
  });

  it('saveNeeds replaces rows, sets status, analysis and size band', async () => {
    const r = await insertCompanyLead(db, 'IN', { campaign: true });
    const base = {
      leadId: r.lead.id,
      companyId: r.company.id,
      status: 'found' as const,
      analysis,
      sizeBand: 'small' as const,
    };
    await saveNeeds(db, {
      ...base,
      needs: [
        {
          service: 'website',
          evidence: 'a',
          confidence: 0.9,
          source: 'rule',
          ruleKey: 'no_website',
        },
        { service: 'booking', evidence: 'b', confidence: 0.6, source: 'llm', evidenceRefs: ['F1'] },
      ],
    });
    await saveNeeds(db, {
      ...base,
      needs: [
        {
          service: 'website',
          evidence: 'a',
          confidence: 0.9,
          source: 'rule',
          ruleKey: 'no_website',
        },
      ],
    });
    expect(await db.select().from(needSignal).where(eq(needSignal.leadId, r.lead.id))).toHaveLength(
      1,
    );
    expect((await db.select().from(lead).where(eq(lead.id, r.lead.id)))[0]!.needsStatus).toBe(
      'found',
    );
    expect((await db.select().from(company).where(eq(company.id, r.company.id)))[0]!.sizeBand).toBe(
      'small',
    );
  });
});
