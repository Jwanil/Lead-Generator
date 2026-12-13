import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { BudgetExceededError, DEFAULT_API_BUDGETS } from '@leadgen/core/usage';
import { company } from '@leadgen/db';
import { insertCompanyLead, resetData } from '@leadgen/db/testing';
import { FakeSearchProvider } from '@leadgen/integrations/search';
import type { SearchProvider, SearchResult } from '@leadgen/integrations/search';
import { eq } from 'drizzle-orm';
import { activity } from '@leadgen/db';
import { createEnrichProcessor } from './enrich';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';

let deps: TestWorkerDeps;
let calls: string[];

/** A fake search that, like Brave, checks the budget first and counts real calls. */
function guarded(results: Record<string, SearchResult[]>, d: () => TestWorkerDeps): SearchProvider {
  const inner = new FakeSearchProvider({ results });
  return {
    name: 'fake',
    async search(q, o) {
      await d().usage.assertWithinBudget('brave', 'web', 1);
      calls.push(q);
      return inner.search(q, o);
    },
  };
}

async function setup(results: Record<string, SearchResult[]>, budgets = DEFAULT_API_BUDGETS) {
  calls = [];
  await deps?.close();
  deps = await createTestWorkerDeps({ budgets });
  deps.integrations.search = guarded(results, () => deps);
  await resetData(deps.db);
}
afterAll(async () => deps?.close());
beforeEach(() => {
  calls = [];
});

const acts = (leadId: string) => deps.db.select().from(activity).where(eq(activity.leadId, leadId));
const queues = () => deps.enqueued.map((j) => j.queue);
const run = (c: { id: string }, l: { id: string }) =>
  runJob(createEnrichProcessor(deps), 'company', { companyId: c.id, leadId: l.id });

describe('enrich', () => {
  it('IN: finds a missing website through search', async () => {
    await setup({
      '"Smile Dental Clinic" Ahmedabad': [
        { url: 'https://smiledental.example/', title: 'Smile Dental Clinic', snippet: '' },
        {
          url: 'https://www.justdial.com/Ahmedabad/Smile-Dental',
          title: 'Smile Dental',
          snippet: '',
        },
      ],
    });
    const { company: c, lead: l } = await insertCompanyLead(deps.db, 'IN', {
      company: {
        name: 'Smile Dental Clinic',
        websiteUrl: null,
        websiteSource: null,
        domain: null,
        hasWebsite: false,
      },
    });
    await run(c, l);
    const [row] = await deps.db.select().from(company).where(eq(company.id, c.id));
    expect(row).toMatchObject({
      websiteUrl: 'https://smiledental.example/',
      websiteSource: 'website',
      hasWebsite: true,
      domain: 'smiledental.example',
    });
    const a = (await acts(l.id)).find((x) => x.type === 'company.enriched');
    expect(a!.payload).toEqual({ websiteFound: true, via: 'search' });
    expect(queues()).toEqual(['audit']);
  });

  it('US: Facebook only keeps the social link and skips audit', async () => {
    const fb = 'https://www.facebook.com/austinplumbing';
    await setup({
      '"Austin Plumbing Co" Austin': [
        { url: fb, title: 'Austin Plumbing Co', snippet: '' },
        {
          url: 'https://www.yelp.com/biz/austin-plumbing',
          title: 'Austin Plumbing Co',
          snippet: '',
        },
      ],
    });
    const { company: c, lead: l } = await insertCompanyLead(deps.db, 'US', {
      company: {
        name: 'Austin Plumbing Co',
        websiteUrl: fb,
        websiteSource: 'places',
        domain: null,
        hasWebsite: false,
      },
    });
    await run(c, l);
    const [row] = await deps.db.select().from(company).where(eq(company.id, c.id));
    expect(row!.socialLinks).toContain(fb);
    expect(row!.hasWebsite).toBe(false);
    expect(queues()).toEqual(['analyze-needs']);
  });

  it('an own website makes no search call and enqueues audit', async () => {
    await setup({});
    const { company: c, lead: l } = await insertCompanyLead(deps.db, 'US');
    await run(c, l);
    expect(calls).toEqual([]);
    expect(queues()).toEqual(['audit']);
    const a = (await acts(l.id)).find((x) => x.type === 'company.enriched');
    expect(a!.payload).toMatchObject({ websiteFound: true, via: 'existing' });
  });

  it('skips search when the brave budget is spent', async () => {
    await setup(
      {
        '"Smile Dental Clinic" Ahmedabad': [
          { url: 'https://smiledental.example/', title: 'Smile Dental', snippet: '' },
        ],
      },
      { ...DEFAULT_API_BUDGETS, brave: { dailyUnits: 0, monthlyUnits: null, monthlyUsd: null } },
    );
    const { company: c, lead: l } = await insertCompanyLead(deps.db, 'IN', {
      company: {
        name: 'Smile Dental Clinic',
        websiteUrl: null,
        websiteSource: null,
        domain: null,
        hasWebsite: false,
      },
    });
    await run(c, l);
    expect(calls).toEqual([]);
    const a = (await acts(l.id)).find((x) => x.type === 'company.enriched');
    expect(a!.payload).toEqual({ searchSkipped: 'budget' });
    expect(queues()).toEqual(['analyze-needs']);
    expect(new BudgetExceededError('brave', 'web', 'day')).toBeInstanceOf(Error);
  });

  it.each(['IN', 'US'] as const)(
    '%s: fills timezone, currency and tier on a manual company',
    async (preset) => {
      await setup({});
      const { company: c, lead: l } = await insertCompanyLead(deps.db, preset, {
        company: {
          source: 'manual',
          timezone: null,
          currency: null,
          cityTier: null,
          region: preset === 'IN' ? 'GJ' : 'TX',
          city: preset === 'IN' ? 'Ahmedabad' : 'Austin',
        },
      });
      await run(c, l);
      const [row] = await deps.db.select().from(company).where(eq(company.id, c.id));
      expect(row!.timezone).toBe(preset === 'IN' ? 'Asia/Kolkata' : 'America/Chicago');
      expect(row!.currency).toBe(preset === 'IN' ? 'INR' : 'USD');
      expect(row!.cityTier).not.toBeNull();
    },
  );

  it('re-running does not duplicate social links', async () => {
    const fb = 'https://www.facebook.com/austinplumbing';
    await setup({
      '"Austin Plumbing Co" Austin': [{ url: fb, title: 'Austin Plumbing Co', snippet: '' }],
    });
    const { company: c, lead: l } = await insertCompanyLead(deps.db, 'US', {
      company: { name: 'Austin Plumbing Co', websiteUrl: fb, domain: null, hasWebsite: false },
    });
    await run(c, l);
    await run(c, l);
    const [row] = await deps.db.select().from(company).where(eq(company.id, c.id));
    expect(row!.socialLinks).toEqual([fb]);
  });
});
