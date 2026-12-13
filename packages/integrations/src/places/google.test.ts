import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetExceededError, estimateCostUsd, type UsageRecord } from '@leadgen/core/usage';
import { server } from '../testing/msw';
import { GooglePlacesClient } from './google';
import { DETAILS_FIELD_MASK, type PlaceDetails, type PlacesCache } from './types';

const KEY = 'test-secret-key-123';
const BASE = 'https://places.googleapis.com/v1';

function memCache(): PlacesCache & { store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(id, kind) {
      return store.get(`${kind}:${id}`) ?? null;
    },
    async set(id, kind, v) {
      store.set(`${kind}:${id}`, v);
    },
  };
}
function usageFake(opts: { exceeded?: boolean } = {}) {
  const records: UsageRecord[] = [];
  const order: string[] = [];
  return {
    records,
    order,
    async record(r: UsageRecord) {
      order.push('record');
      records.push(r);
    },
    async assertWithinBudget(provider: 'google_places', endpoint: string) {
      order.push('budget');
      if (opts.exceeded) throw new BudgetExceededError(provider, endpoint, 'day');
    },
  };
}
/** Advance fake time in 50 ms steps (letting MSW respond in between) until `done`. */
async function pump(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) {
    await vi.advanceTimersByTimeAsync(50);
    await new Promise<void>((r) => setImmediate(r));
  }
}
const make = (usage = usageFake(), cache = memCache()) => ({
  usage,
  cache,
  client: new GooglePlacesClient({ apiKey: KEY, usage: usage as never, cache }),
});

/** Realistic Places API (New) bodies: displayName/location use the raw API shapes. */
const apiIn = {
  id: 'FAKE_IN_001',
  displayName: { text: 'Fake Smile Dental Clinic', languageCode: 'en' },
  formattedAddress: '12 Test Road, Navrangpura, Ahmedabad, Gujarat 380009, India',
  nationalPhoneNumber: '098765 00001',
  websiteUri: 'https://smile.example',
  rating: 4.5,
  userRatingCount: 132,
  businessStatus: 'OPERATIONAL',
  types: ['dentist', 'health', 'point_of_interest', 'establishment'],
  regularOpeningHours: {
    openNow: true,
    periods: [{ open: { day: 1, hour: 9, minute: 0 }, close: { day: 1, hour: 18, minute: 0 } }],
    weekdayDescriptions: ['Monday: 9:00 AM - 6:00 PM', 'Sunday: Closed'],
  },
  googleMapsUri: 'https://maps.google.com/?cid=1111111111',
  addressComponents: [
    {
      longText: 'Ahmedabad',
      shortText: 'Ahmedabad',
      types: ['locality', 'political'],
      languageCode: 'en',
    },
    {
      longText: 'Gujarat',
      shortText: 'GJ',
      types: ['administrative_area_level_1', 'political'],
      languageCode: 'en',
    },
  ],
  location: { latitude: 23.0396, longitude: 72.5594 },
};
const apiUs = {
  id: 'FAKE_US_001',
  displayName: { text: 'Fake Lone Star Plumbing', languageCode: 'en' },
  formattedAddress: '100 Test St, Austin, TX 78701, USA',
  nationalPhoneNumber: '(512) 555-0101',
  rating: 4.8,
  userRatingCount: 57,
  businessStatus: 'CLOSED_TEMPORARILY',
  types: ['plumber', 'point_of_interest', 'establishment'],
  googleMapsUri: 'https://maps.google.com/?cid=2222222222',
  location: { latitude: 30.2672, longitude: -97.7431 },
};
const detailsIn: PlaceDetails = {
  id: 'FAKE_IN_001',
  displayName: 'Fake Smile Dental Clinic',
  formattedAddress: apiIn.formattedAddress,
  nationalPhoneNumber: '098765 00001',
  websiteUri: 'https://smile.example',
  rating: 4.5,
  userRatingCount: 132,
  businessStatus: 'OPERATIONAL',
  types: ['dentist', 'health', 'point_of_interest', 'establishment'],
  regularOpeningHours: { weekdayDescriptions: ['Monday: 9:00 AM - 6:00 PM', 'Sunday: Closed'] },
  googleMapsUri: 'https://maps.google.com/?cid=1111111111',
  addressComponents: [
    { longText: 'Ahmedabad', shortText: 'Ahmedabad', types: ['locality', 'political'] },
    { longText: 'Gujarat', shortText: 'GJ', types: ['administrative_area_level_1', 'political'] },
  ],
  location: { lat: 23.0396, lng: 72.5594 },
};
const detailsUs: PlaceDetails = {
  id: 'FAKE_US_001',
  displayName: 'Fake Lone Star Plumbing',
  formattedAddress: '100 Test St, Austin, TX 78701, USA',
  nationalPhoneNumber: '(512) 555-0101',
  websiteUri: null,
  rating: 4.8,
  userRatingCount: 57,
  businessStatus: 'CLOSED_TEMPORARILY',
  types: ['plumber', 'point_of_interest', 'establishment'],
  regularOpeningHours: null,
  googleMapsUri: 'https://maps.google.com/?cid=2222222222',
  addressComponents: [],
  location: { lat: 30.2672, lng: -97.7431 },
};
const details = detailsIn;
describe('GooglePlacesClient.textSearch', () => {
  it('posts the field-masked request, records usage and returns ids and token', async () => {
    let seen: { headers: Headers; body: unknown } | undefined;
    server.use(
      http.post(`${BASE}/places:searchText`, async ({ request }) => {
        seen = { headers: request.headers, body: await request.json() };
        return HttpResponse.json({ places: [{ id: 'A' }, { id: 'B' }], nextPageToken: 'tok' });
      }),
    );
    const { client, usage } = make();
    const page = await client.textSearch(
      { textQuery: 'dental clinics in ahmedabad', regionCode: 'IN' },
      { campaignId: 'c1' },
    );
    expect(page).toEqual({ placeIds: ['A', 'B'], nextPageToken: 'tok' });
    expect(seen?.headers.get('x-goog-api-key')).toBe(KEY);
    expect(seen?.headers.get('x-goog-fieldmask')).toBe('places.id,nextPageToken');
    expect(seen?.body).toEqual({
      textQuery: 'dental clinics in ahmedabad',
      regionCode: 'IN',
      pageSize: 20,
    });
    expect(usage.records).toEqual([
      {
        provider: 'google_places',
        endpoint: 'searchText',
        units: 1,
        costUsd: estimateCostUsd('google_places', 'searchText', 1),
        campaignId: 'c1',
      },
    ]);
    expect(usage.order).toEqual(['budget', 'record']);
  });

  it('sends pageToken and maps a missing token to null', async () => {
    let body: unknown;
    server.use(
      http.post(`${BASE}/places:searchText`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({});
      }),
    );
    const page = await make().client.textSearch({
      textQuery: 'q',
      regionCode: 'US',
      pageToken: 'next',
    });
    expect(page).toEqual({ placeIds: [], nextPageToken: null });
    expect(body).toMatchObject({ pageToken: 'next' });
  });

  it('throws BudgetExceededError before any HTTP call', async () => {
    let calls = 0;
    server.use(
      http.post(`${BASE}/places:searchText`, () => {
        calls += 1;
        return HttpResponse.json({});
      }),
    );
    const { client, usage } = make(usageFake({ exceeded: true }));
    await expect(client.textSearch({ textQuery: 'q', regionCode: 'IN' })).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(calls).toBe(0);
    expect(usage.records).toEqual([]);
  });
});

describe('GooglePlacesClient.nearbySearch', () => {
  it('posts the circle restriction with field mask places.id', async () => {
    let seen: { headers: Headers; body: unknown } | undefined;
    server.use(
      http.post(`${BASE}/places:searchNearby`, async ({ request }) => {
        seen = { headers: request.headers, body: await request.json() };
        return HttpResponse.json({ places: [{ id: 'N1' }] });
      }),
    );
    const { client, usage } = make();
    const ids = await client.nearbySearch({
      center: { lat: 23.03, lng: 72.55 },
      radiusM: 1500,
      includedTypes: ['dentist'],
      regionCode: 'IN',
    });
    expect(ids).toEqual(['N1']);
    expect(seen?.headers.get('x-goog-fieldmask')).toBe('places.id');
    expect(seen?.body).toEqual({
      includedTypes: ['dentist'],
      maxResultCount: 20,
      locationRestriction: {
        circle: { center: { latitude: 23.03, longitude: 72.55 }, radius: 1500 },
      },
      regionCode: 'IN',
    });
    expect(usage.records[0]).toMatchObject({ endpoint: 'searchNearby', units: 1 });
  });
});

describe('GooglePlacesClient.details', () => {
  it('uses the exact field mask and caches within the TTL', async () => {
    let calls = 0;
    let mask: string | null = null;
    let key: string | null = null;
    server.use(
      http.get(`${BASE}/places/FAKE_IN_001`, ({ request }) => {
        calls += 1;
        mask = request.headers.get('x-goog-fieldmask');
        key = request.headers.get('x-goog-api-key');
        expect(new URL(request.url).search).toBe('');
        return HttpResponse.json(apiIn);
      }),
    );
    const { client, usage } = make();
    expect(await client.details('FAKE_IN_001')).toEqual(details);
    expect(mask).toBe(DETAILS_FIELD_MASK);
    expect(key).toBe(KEY);
    expect(await client.details('FAKE_IN_001')).toEqual(details);
    expect(calls).toBe(1);
    expect(usage.records).toHaveLength(1);
    expect(usage.records[0]).toMatchObject({ endpoint: 'details', units: 1 });
  });

  it('maps a realistic IN body to PlaceDetails (and caches the mapped shape)', async () => {
    server.use(http.get(`${BASE}/places/FAKE_IN_001`, () => HttpResponse.json(apiIn)));
    const { client, cache } = make();
    const d = await client.details('FAKE_IN_001');
    expect(d).toEqual(detailsIn);
    expect(typeof d?.displayName).toBe('string');
    expect(d?.location).toEqual({ lat: 23.0396, lng: 72.5594 });
    expect(cache.store.get('details:FAKE_IN_001')).toEqual(detailsIn);
  });

  it('maps a sparse US body with null/empty defaults', async () => {
    server.use(http.get(`${BASE}/places/FAKE_US_001`, () => HttpResponse.json(apiUs)));
    expect(await make().client.details('FAKE_US_001')).toEqual(detailsUs);
  });

  it('defaults every optional field when the body has only an id', async () => {
    server.use(http.get(`${BASE}/places/BARE`, () => HttpResponse.json({ id: 'BARE' })));
    expect(await make().client.details('BARE')).toEqual({
      id: 'BARE',
      displayName: '',
      formattedAddress: null,
      nationalPhoneNumber: null,
      websiteUri: null,
      rating: null,
      userRatingCount: null,
      businessStatus: null,
      types: [],
      regularOpeningHours: null,
      googleMapsUri: null,
      addressComponents: [],
      location: null,
    });
  });

  it('returns null on 404', async () => {
    server.use(http.get(`${BASE}/places/GONE`, () => new HttpResponse(null, { status: 404 })));
    expect(await make().client.details('GONE')).toBeNull();
  });

  describe('retries', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] }));
    afterEach(() => vi.useRealTimers());

    it('retries 429 and 5xx with 100/400/1600 ms backoff, then throws', async () => {
      const times: number[] = [];
      const t0 = Date.now();
      server.use(
        http.get(`${BASE}/places/BUSY`, () => {
          times.push(Date.now() - t0);
          return new HttpResponse(null, { status: times.length % 2 ? 429 : 503 });
        }),
      );
      const p = make().client.details('BUSY');
      const assertion = expect(p).rejects.toThrow(/HTTP (429|503)/);
      await pump(() => times.length >= 4);
      await assertion;
      expect(times).toHaveLength(4);
      // attempts land at 0, 100, 500 and 2100 ms of fake time
      expect(times.map((t) => Math.round(t / 100) * 100)).toEqual([0, 100, 500, 2100]);
    });

    it('does not retry other 4xx', async () => {
      let calls = 0;
      server.use(
        http.get(`${BASE}/places/BAD`, () => {
          calls += 1;
          return new HttpResponse(null, { status: 403 });
        }),
      );
      await expect(make().client.details('BAD')).rejects.toThrow(/HTTP 403/);
      expect(calls).toBe(1);
    });

    it('recovers when a retry succeeds', async () => {
      let calls = 0;
      server.use(
        http.get(`${BASE}/places/FLAKY`, () => {
          calls += 1;
          return calls === 1 ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(apiIn);
        }),
      );
      const p = make().client.details('FLAKY');
      await pump(() => calls >= 2);
      expect(await p).toEqual(details);
      expect(calls).toBe(2);
    });
  });

  it('never leaks the API key in thrown errors', async () => {
    server.use(
      http.get(`${BASE}/places/BAD`, () => HttpResponse.text(`denied ${KEY}`, { status: 403 })),
    );
    const err = await make()
      .client.details('BAD')
      .catch((e: unknown) => e);
    expect(String(err)).not.toContain(KEY);
    expect(JSON.stringify(err, Object.getOwnPropertyNames(err as object))).not.toContain(KEY);
  });
});

describe('GooglePlacesClient.reviews', () => {
  const body = {
    reviews: Array.from({ length: 7 }, (_, i) => ({
      text: { text: `review ${i}`, languageCode: 'en' },
      rating: 5 - (i % 3),
      authorAttribution: { displayName: 'Someone' },
    })),
  };
  it('returns only text and rating, caps at 5 and caches', async () => {
    let calls = 0;
    let mask: string | null = null;
    server.use(
      http.get(`${BASE}/places/FAKE_IN_001`, ({ request }) => {
        calls += 1;
        mask = request.headers.get('x-goog-fieldmask');
        return HttpResponse.json(body);
      }),
    );
    const { client, usage } = make();
    const out = await client.reviews('FAKE_IN_001');
    expect(out).toEqual([
      { text: 'review 0', rating: 5 },
      { text: 'review 1', rating: 4 },
      { text: 'review 2', rating: 3 },
      { text: 'review 3', rating: 5 },
      { text: 'review 4', rating: 4 },
    ]);
    expect(mask).toBe('reviews');
    expect(usage.records[0]).toMatchObject({ endpoint: 'reviews', units: 1 });
    expect(await client.reviews('FAKE_IN_001')).toEqual(out);
    expect(calls).toBe(1);
    expect(usage.records).toHaveLength(1);
  });

  it('returns [] when there are no reviews or the place is gone', async () => {
    server.use(
      http.get(`${BASE}/places/NONE`, () => HttpResponse.json({})),
      http.get(`${BASE}/places/GONE`, () => new HttpResponse(null, { status: 404 })),
    );
    const { client } = make();
    expect(await client.reviews('NONE')).toEqual([]);
    expect(await client.reviews('GONE')).toEqual([]);
  });
});

describe('GooglePlacesClient.resolveLocation', () => {
  it('searches localities and maps location and viewport', async () => {
    let seen: { headers: Headers; body: unknown } | undefined;
    server.use(
      http.post(`${BASE}/places:searchText`, async ({ request }) => {
        seen = { headers: request.headers, body: await request.json() };
        return HttpResponse.json({
          places: [
            {
              location: { latitude: 23.02, longitude: 72.57 },
              viewport: {
                low: { latitude: 22.9, longitude: 72.4 },
                high: { latitude: 23.1, longitude: 72.7 },
              },
            },
          ],
        });
      }),
    );
    const out = await make().client.resolveLocation('Ahmedabad, Gujarat', 'IN');
    expect(seen?.headers.get('x-goog-fieldmask')).toBe('places.location,places.viewport');
    expect(seen?.body).toMatchObject({
      textQuery: 'Ahmedabad, Gujarat',
      includedType: 'locality',
      regionCode: 'IN',
    });
    expect(out).toEqual({
      center: { lat: 23.02, lng: 72.57 },
      viewport: { low: { lat: 22.9, lng: 72.4 }, high: { lat: 23.1, lng: 72.7 } },
    });
  });

  it('returns null when nothing matches', async () => {
    server.use(http.post(`${BASE}/places:searchText`, () => HttpResponse.json({})));
    expect(await make().client.resolveLocation('Nowhere', 'US')).toBeNull();
  });
});
