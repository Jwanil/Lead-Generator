import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { company } from '../schema';
import { createTestDb, insertCompanyLead, resetData } from '../testing';
import { loadEnrichTarget, saveEnrichment } from './enrich';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

describe.each(['IN', 'US'] as const)('enrich repo (%s)', (preset) => {
  it('loads the target with normalised social links', async () => {
    const { company: c, lead: l } = await insertCompanyLead(db, preset, {
      company: { socialLinks: ['https://facebook.com/x'], websiteUrl: null, websiteSource: null },
    });
    const t = await loadEnrichTarget(db, l.id);
    expect(t).toMatchObject({
      leadId: l.id,
      companyId: c.id,
      name: c.name,
      nameSource: 'places',
      country: c.country,
      websiteUrl: null,
      websiteSource: null,
      timezone: c.timezone,
      socialLinks: ['https://facebook.com/x'],
    });
  });

  it('returns null for an unknown lead and [] for missing social links', async () => {
    expect(await loadEnrichTarget(db, '00000000-0000-0000-0000-000000000000')).toBeNull();
    const { lead: l } = await insertCompanyLead(db, preset, { company: { socialLinks: null } });
    expect((await loadEnrichTarget(db, l.id))!.socialLinks).toEqual([]);
  });

  it('saves only the given fields', async () => {
    const { company: c } = await insertCompanyLead(db, preset);
    await saveEnrichment(db, c.id, {
      websiteUrl: 'https://found.example/',
      websiteSource: 'website',
      domain: 'found.example',
      hasWebsite: true,
      socialLinks: ['https://facebook.com/a'],
    });
    const [row] = await db.select().from(company).where(eq(company.id, c.id));
    expect(row).toMatchObject({
      websiteUrl: 'https://found.example/',
      websiteSource: 'website',
      domain: 'found.example',
      hasWebsite: true,
      socialLinks: ['https://facebook.com/a'],
      timezone: c.timezone,
      name: c.name,
    });
    await saveEnrichment(db, c.id, { timezone: 'UTC', cityTier: 2 });
    const [row2] = await db.select().from(company).where(eq(company.id, c.id));
    expect(row2).toMatchObject({ timezone: 'UTC', cityTier: 2, domain: 'found.example' });
  });
});
