import { describe, expect, it } from 'vitest';
import { BudgetExceededError, type BudgetGuard } from '@leadgen/core/usage';
import { FakePlacesClient } from './fake';

describe('FakePlacesClient', () => {
  const client = new FakePlacesClient();

  it('returns the Ahmedabad dental fixture (IN)', async () => {
    const page = await client.textSearch({
      textQuery: 'Dental Clinics in Ahmedabad, Gujarat',
      regionCode: 'IN',
    });
    expect(page.placeIds).toHaveLength(8);
    expect(page.nextPageToken).toBeNull();
    const all = await Promise.all(page.placeIds.map((id) => client.details(id)));
    const ds = all.map((d) => d!);
    expect(ds.every((d) => /^FAKE_IN_\d{3}$/.test(d.id))).toBe(true);
    expect(ds.filter((d) => !d.websiteUri)).toHaveLength(2);
    expect(ds.filter((d) => d.websiteUri?.includes('wa.me'))).toHaveLength(1);
    expect(ds.filter((d) => d.websiteUri?.includes('justdial.com'))).toHaveLength(1);
    expect(ds.filter((d) => d.businessStatus === 'CLOSED_PERMANENTLY')).toHaveLength(1);
    const phones = ds.map((d) => d.nationalPhoneNumber);
    expect(phones.filter((p, i) => p && phones.indexOf(p) !== i)).toHaveLength(1);
  });

  it('returns the Austin plumber fixture (US)', async () => {
    const page = await client.textSearch({ textQuery: 'plumbers in austin, tx', regionCode: 'US' });
    expect(page.placeIds).toHaveLength(8);
    const ds = (await Promise.all(page.placeIds.map((id) => client.details(id)))).map((d) => d!);
    expect(ds.every((d) => /^FAKE_US_\d{3}$/.test(d.id))).toBe(true);
    expect(ds.filter((d) => !d.websiteUri)).toHaveLength(2);
    expect(ds.filter((d) => d.websiteUri?.includes('facebook.com'))).toHaveLength(1);
    expect(ds.filter((d) => d.businessStatus === 'CLOSED_TEMPORARILY')).toHaveLength(1);
    const hosts = ds.flatMap((d) => (d.websiteUri ? [new URL(d.websiteUri).hostname] : []));
    expect(hosts.filter((h, i) => hosts.indexOf(h) !== i)).toHaveLength(1);
    for (const d of ds)
      if (d.websiteUri && !/facebook/.test(d.websiteUri)) expect(d.websiteUri).toMatch(/\.example/);
  });

  it('returns [] / null for unknown queries and ids', async () => {
    expect(await client.textSearch({ textQuery: 'nothing', regionCode: 'US' })).toEqual({
      placeIds: [],
      nextPageToken: null,
    });
    expect(await client.details('FAKE_XX_999')).toBeNull();
    expect(await client.reviews('FAKE_XX_999')).toEqual([]);
    expect(await client.resolveLocation('ahmedabad, gujarat', 'IN')).not.toBeNull();
  });

  it('accepts custom fixtures', async () => {
    const c = new FakePlacesClient({
      fixtures: { textSearch: { q: ['X'] }, nearby: ['N'], details: {}, reviews: {} },
    });
    expect((await c.textSearch({ textQuery: 'Q', regionCode: 'US' })).placeIds).toEqual(['X']);
    expect(
      await c.nearbySearch({
        center: { lat: 0, lng: 0 },
        radiusM: 1,
        includedTypes: [],
        regionCode: 'US',
      }),
    ).toEqual(['N']);
  });
});

describe('FakePlacesClient budget guard', () => {
  const calls: string[] = [];
  const zero: BudgetGuard = {
    async assertWithinBudget(provider, endpoint) {
      calls.push(`${provider}:${endpoint}`);
      throw new BudgetExceededError(provider, endpoint, 'day');
    },
  };
  const client = new FakePlacesClient({ usage: zero });

  it('throws BudgetExceededError from every method when the daily budget is 0', async () => {
    const q = { textQuery: 'plumbers in austin, tx', regionCode: 'US' };
    await expect(client.textSearch(q)).rejects.toBeInstanceOf(BudgetExceededError);
    await expect(
      client.nearbySearch({
        center: { lat: 0, lng: 0 },
        radiusM: 1,
        includedTypes: [],
        regionCode: 'US',
      }),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    await expect(client.details('FAKE_US_001')).rejects.toBeInstanceOf(BudgetExceededError);
    await expect(client.reviews('FAKE_US_001')).rejects.toBeInstanceOf(BudgetExceededError);
    expect(calls).toEqual([
      'google_places:searchText',
      'google_places:searchNearby',
      'google_places:details',
      'google_places:reviews',
    ]);
  });

  it('changes nothing when usage is absent', async () => {
    const plain = new FakePlacesClient();
    const page = await plain.textSearch({ textQuery: 'plumbers in austin, tx', regionCode: 'US' });
    expect(page.placeIds).toHaveLength(8);
  });
});
