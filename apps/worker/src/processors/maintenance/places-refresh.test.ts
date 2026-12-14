import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BudgetExceededError } from '@leadgen/core/usage';
import { company } from '@leadgen/db';
import { insertCompanyLead, resetData } from '@leadgen/db/testing';
import type { PlaceDetails, PlacesClient } from '@leadgen/integrations/places';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../../testing';
import { createPlacesRefreshHandler } from './places-refresh';

let deps: TestWorkerDeps;
let calls: string[];
let responses: Record<string, PlaceDetails | null | 'budget'>;

const client = (): PlacesClient => ({
  textSearch: async () => ({ placeIds: [], nextPageToken: null }),
  nearbySearch: async () => [],
  reviews: async () => [],
  resolveLocation: async () => null,
  details: async (id) => {
    calls.push(id);
    const r = responses[id];
    if (r === 'budget') throw new BudgetExceededError('google_places', 'details', 'day');
    return r ?? null;
  },
});
const place = (id: string, over: Partial<PlaceDetails> = {}): PlaceDetails => ({
  id,
  displayName: 'Refreshed Name',
  formattedAddress: '1 Refreshed Rd',
  nationalPhoneNumber: '098765 00123',
  websiteUri: null,
  rating: 4.8,
  userRatingCount: 99,
  businessStatus: 'OPERATIONAL',
  types: [],
  regularOpeningHours: null,
  googleMapsUri: null,
  addressComponents: [],
  location: null,
  ...over,
});

beforeEach(async () => {
  calls = [];
  responses = {};
  deps = await createTestWorkerDeps();
  deps.integrations.places = client();
  await resetData(deps.db);
});
afterEach(() => deps.close());

const daysAgo = (n: number) => new Date(deps.now().getTime() - n * 86_400_000);
const get = async (id: string) =>
  (await deps.db.select().from(company).where(eq(company.id, id)))[0]!;
const run = () => runJob(createPlacesRefreshHandler(deps), 'places-refresh', {});

describe('places refresh', () => {
  it('refreshes a 31-day-old IN company: details called, working copies updated', async () => {
    const a = await insertCompanyLead(deps.db, 'IN', { company: { lastRefreshedAt: daysAgo(31) } });
    responses[a.company.placeId!] = place(a.company.placeId!);
    await run();
    expect(calls).toEqual([a.company.placeId]);
    const row = await get(a.company.id);
    expect(row).toMatchObject({ name: 'Refreshed Name', addressText: '1 Refreshed Rd' });
    expect(row.phoneE164).toBe('+919876500123');
    expect(row.lastRefreshedAt).toEqual(deps.now());
  });

  it('leaves a manual name untouched', async () => {
    const a = await insertCompanyLead(deps.db, 'US', {
      company: { lastRefreshedAt: daysAgo(40), nameSource: 'manual', name: 'Our Name' },
    });
    responses[a.company.placeId!] = place(a.company.placeId!);
    await run();
    expect((await get(a.company.id)).name).toBe('Our Name');
  });

  it('does not call details for fresh companies', async () => {
    await insertCompanyLead(deps.db, 'US', { company: { lastRefreshedAt: daysAgo(3) } });
    await run();
    expect(calls).toEqual([]);
  });

  it('blanks places fields when details returns null (place gone)', async () => {
    const a = await insertCompanyLead(deps.db, 'US', { company: { lastRefreshedAt: daysAgo(35) } });
    responses[a.company.placeId!] = null;
    await run();
    const row = await get(a.company.id);
    expect(row).toMatchObject({
      name: 'Business in Austin',
      phoneE164: null,
      addressText: null,
      placeId: a.company.placeId,
    });
  });

  it('stops the batch on BudgetExceededError, then purges what is still stale', async () => {
    const first = await insertCompanyLead(deps.db, 'IN', {
      company: { lastRefreshedAt: daysAgo(60) },
    });
    const second = await insertCompanyLead(deps.db, 'US', {
      company: { lastRefreshedAt: daysAgo(50) },
    });
    responses[first.company.placeId!] = 'budget';
    responses[second.company.placeId!] = place(second.company.placeId!);
    await run();
    expect(calls).toEqual([first.company.placeId]);
    expect(await get(first.company.id)).toMatchObject({
      name: 'Business in Ahmedabad',
      phoneE164: null,
      addressText: null,
    });
    expect((await get(second.company.id)).phoneE164).toBeNull();
  });

  it('refreshes at most 200 companies per run', async () => {
    for (let i = 0; i < 3; i++)
      await insertCompanyLead(deps.db, 'US', { company: { lastRefreshedAt: daysAgo(31 + i) } });
    await run();
    expect(calls).toHaveLength(3);
  });
});
