import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ApiBudgets, BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import { activity, campaign, company, lead } from '@leadgen/db';
import { insertCampaign, resetData } from '@leadgen/db/testing';
import {
  FakePlacesClient,
  type PlaceDetails,
  type PlacesClient,
} from '@leadgen/integrations/places';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createDedupeProcessor } from './dedupe';
import { createDiscoverProcessor } from './discover';

/** The fake, metered like GooglePlacesClient: budget check, then a usage record per call. */
export class MeteredFakePlaces extends FakePlacesClient implements PlacesClient {
  readonly calls: string[] = [];
  constructor(private readonly usage: UsageRecorder & BudgetGuard) {
    super();
  }
  override async details(placeId: string, ctx?: { campaignId?: string | null }) {
    await this.usage.assertWithinBudget('google_places', 'details', 1);
    this.calls.push(`details:${placeId}`);
    const r = await super.details(placeId, ctx);
    await this.usage.record({
      provider: 'google_places',
      endpoint: 'details',
      units: 1,
      costUsd: 0,
      campaignId: ctx?.campaignId ?? null,
    });
    return r;
  }
  override async textSearch(r: Parameters<FakePlacesClient['textSearch']>[0]) {
    await this.usage.assertWithinBudget('google_places', 'searchText', 1);
    this.calls.push('textSearch');
    return super.textSearch(r);
  }
}

let deps: TestWorkerDeps;
let places: MeteredFakePlaces;

async function setup(budgets?: ApiBudgets) {
  if (deps) await deps.close();
  deps = await createTestWorkerDeps(budgets ? { budgets } : {});
  places = new MeteredFakePlaces(deps.usage);
  deps.integrations.places = places;
}

beforeEach(async () => {
  await setup();
  await resetData(deps.db);
});
afterAll(() => deps.close());

const dedupeJobs = () => deps.enqueued.filter((j) => j.queue === 'dedupe');
const enrichJobs = () => deps.enqueued.filter((j) => j.queue === 'enrich');

async function runDiscover(campaignId: string) {
  await runJob(createDiscoverProcessor(deps), 'run', { campaignId, requestedBy: null });
}
async function runDedupes() {
  const p = createDedupeProcessor(deps);
  for (const j of [...dedupeJobs()]) {
    await runJob(p, 'place', j.data as never);
  }
}

describe.each([
  {
    country: 'IN',
    industry: 'dental clinics',
    loc: { city: 'Ahmedabad', region: 'Gujarat' },
    tz: 'Asia/Kolkata',
    currency: 'INR',
    tier: 1,
    city: 'Ahmedabad',
    prefix: 'FAKE_IN_',
    dupe: ['FAKE_IN_007', 'FAKE_IN_006'],
  },
  {
    country: 'US',
    industry: 'plumbers',
    loc: { city: 'Austin', region: 'TX' },
    tz: 'America/Chicago',
    currency: 'USD',
    tier: 1,
    city: 'Austin',
    prefix: 'FAKE_US_',
    dupe: ['FAKE_US_006', 'FAKE_US_005'],
  },
])('discover then dedupe ($country)', (t) => {
  const mk = () =>
    insertCampaign(deps.db, {
      country: t.country,
      industries: [t.industry],
      placeTypes: [],
      locations: [t.loc],
    });

  it('creates companies and leads, merges the duplicate and skips closed places', async () => {
    const c = await mk();
    await runDiscover(c.id);
    expect(dedupeJobs()).toHaveLength(8);
    expect(dedupeJobs().map((j) => j.opts?.jobId)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `dedupe.${c.id}.${t.prefix}00${n}`),
    );
    const [camp] = await deps.db.select().from(campaign).where(eq(campaign.id, c.id));
    expect(camp!.lastDiscovery).toMatchObject({ stoppedBy: 'done', enqueued: 8 });
    const locs = camp!.locations as { center?: unknown; resolvedAt?: string }[];
    expect(locs[0]!.center).toBeTruthy();
    expect(locs[0]!.resolvedAt).toBe(deps.now().toISOString());

    await runDedupes();
    const companies = await deps.db.select().from(company);
    const leads = await deps.db.select().from(lead);
    expect(companies).toHaveLength(6);
    expect(leads).toHaveLength(6);
    for (const co of companies) {
      expect(co).toMatchObject({
        country: t.country,
        timezone: t.tz,
        currency: t.currency,
        cityTier: t.tier,
        city: t.city,
        source: 'places',
        nameSource: 'places',
      });
    }
    const survivor = companies.find((co) => co.placeId === t.dupe[1])!;
    expect(survivor.altPlaceIds).toContain(t.dupe[0]);
    const acts = await deps.db.select().from(activity);
    expect(acts.filter((a) => a.type === 'lead.created')).toHaveLength(6);
    expect(enrichJobs()).toHaveLength(6);
  });

  it('re-running creates nothing and makes no second details call', async () => {
    const c = await mk();
    await runDiscover(c.id);
    await runDedupes();
    const detailCalls = places.calls.filter((x) => x.startsWith('details:')).length;
    const enrichBefore = enrichJobs().length;
    const jobsBefore = deps.enqueued.length;
    // BullMQ keeps completed job ids, so the same campaign enqueues nothing new...
    await runDiscover(c.id);
    expect(deps.enqueued).toHaveLength(jobsBefore);
    // ...and a retried dedupe job for a known place (aliases included) makes no Places call.
    const p = createDedupeProcessor(deps);
    for (const j of dedupeJobs()) {
      if ((j.data as { placeId: string }).placeId.endsWith('008')) continue; // closed, never stored
      await runJob(p, 'place', j.data as never);
    }
    expect(places.calls.filter((x) => x.startsWith('details:'))).toHaveLength(detailCalls);
    expect(await deps.db.select().from(company)).toHaveLength(6);
    expect(await deps.db.select().from(lead)).toHaveLength(6);
    expect(
      (await deps.db.select().from(activity)).filter((a) => a.type === 'lead.created'),
    ).toHaveLength(6);
    expect(enrichBefore).toBe(6);
    expect(enrichJobs()).toHaveLength(6);
  });

  it('retries after an enqueue failure after commit: enrich once, lead.created once', async () => {
    const c = await mk();
    const data = {
      campaignId: c.id,
      placeId: `${t.prefix}001`,
      city: t.city,
      via: 'text' as const,
    };
    const realEnqueue = deps.enqueue;
    let fail = true;
    deps.enqueue = (async (...a: Parameters<typeof realEnqueue>) => {
      if (fail && a[0] === 'enrich') {
        fail = false;
        throw new Error('redis down');
      }
      return realEnqueue(...a);
    }) as typeof realEnqueue;
    const p = createDedupeProcessor(deps);
    await expect(runJob(p, 'place', data)).rejects.toThrow('redis down');
    expect(await deps.db.select().from(lead)).toHaveLength(1); // committed
    expect(enrichJobs()).toHaveLength(0);
    // Retry: the place id is now known, so no Places call, but enrich is still enqueued.
    const detailsBefore = places.calls.filter((x) => x.startsWith('details:')).length;
    await runJob(p, 'place', data);
    await runJob(p, 'place', data); // a further duplicate delivery changes nothing
    expect(places.calls.filter((x) => x.startsWith('details:'))).toHaveLength(detailsBefore);
    expect(enrichJobs()).toHaveLength(1);
    expect(await deps.db.select().from(lead)).toHaveLength(1);
    expect(
      (await deps.db.select().from(activity)).filter((a) => a.type === 'lead.created'),
    ).toHaveLength(1);
  });

  it('the known place-id path enqueues enrich on retry when it failed before', async () => {
    const c = await mk();
    const data = {
      campaignId: c.id,
      placeId: `${t.prefix}001`,
      city: t.city,
      via: 'text' as const,
    };
    await runJob(createDedupeProcessor(deps), 'place', data);
    expect(enrichJobs()).toHaveLength(1);
    // Simulate a lost enrich job (enqueue failed on an earlier pass of the known-id path).
    const realEnqueue = deps.enqueue;
    deps.enqueued.length = 0;
    const lost: typeof realEnqueue = (async () => {
      throw new Error('redis down');
    }) as typeof realEnqueue;
    deps.enqueue = lost;
    await expect(runJob(createDedupeProcessor(deps), 'place', data)).rejects.toThrow('redis down');
    deps.enqueue = realEnqueue;
    await runJob(createDedupeProcessor(deps), 'place', data);
    expect(enrichJobs()).toHaveLength(1);
    expect(
      (await deps.db.select().from(activity)).filter((a) => a.type === 'lead.created'),
    ).toHaveLength(1);
  });

  it('a second campaign gets a second lead for the same company', async () => {
    const c1 = await mk();
    await runDiscover(c1.id);
    await runDedupes();
    const c2 = await mk();
    deps.enqueued.length = 0;
    await runDiscover(c2.id);
    await runDedupes();
    expect(await deps.db.select().from(company)).toHaveLength(6);
    expect(await deps.db.select().from(lead)).toHaveLength(12);
  });
});

describe('budgets', () => {
  it('records 3 details and re-enqueues the rest for the next day', async () => {
    await setup({
      'google_places:details': { dailyUnits: 3, monthlyUnits: null, monthlyUsd: null },
    });
    await resetData(deps.db);
    const c = await insertCampaign(deps.db, {
      country: 'US',
      industries: ['plumbers'],
      locations: [{ city: 'Austin', region: 'TX' }],
    });
    await runDiscover(c.id);
    await runDedupes();
    expect(deps.usage.calls('google_places', 'details')).toHaveLength(3);
    const retries = dedupeJobs().filter((j) => j.opts?.delay !== undefined);
    expect(retries).toHaveLength(5);
    // 2026-12-14T05:30Z -> next UTC midnight is 18.5 h away
    expect(retries[0]!.opts!.delay).toBe(18.5 * 3_600_000);
    expect(retries[0]!.opts!.jobId).toBe(
      `dedupe.${c.id}.${(retries[0]!.data as { placeId: string }).placeId}.b20261215`,
    );
    expect(await deps.db.select().from(company)).toHaveLength(3);
  });

  it('discover stops with budget when searchText is exhausted', async () => {
    await setup({
      'google_places:searchText': { dailyUnits: 0, monthlyUnits: null, monthlyUsd: null },
    });
    await resetData(deps.db);
    const c = await insertCampaign(deps.db, {
      country: 'IN',
      industries: ['dental clinics'],
      locations: [{ city: 'Ahmedabad', region: 'Gujarat' }],
    });
    await runDiscover(c.id);
    const [camp] = await deps.db.select().from(campaign).where(eq(campaign.id, c.id));
    expect(camp!.lastDiscovery).toMatchObject({
      stoppedBy: 'budget',
      budgetKey: 'google_places:searchText',
    });
    expect(dedupeJobs()).toHaveLength(0);
  });
});

describe('place details', () => {
  it('skips a place that details reports as gone', async () => {
    const c = await insertCampaign(deps.db, { country: 'IN' });
    await runJob(createDedupeProcessor(deps), 'place', {
      campaignId: c.id,
      placeId: 'FAKE_IN_NOPE',
      city: 'Ahmedabad',
      via: 'text',
    });
    expect(await deps.db.select().from(company)).toHaveLength(0);
  });
});

export type { PlaceDetails };
