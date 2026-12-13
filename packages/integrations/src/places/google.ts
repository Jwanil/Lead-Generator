import type { LatLng } from '@leadgen/core/geo';
import { estimateCostUsd, type BudgetGuard, type UsageRecorder } from '@leadgen/core/usage';
import {
  DETAILS_FIELD_MASK,
  type CallCtx,
  type PlaceDetails,
  type PlaceIdPage,
  type PlaceReviewSnippet,
  type PlacesCache,
  type PlacesClient,
  type ResolvedLocation,
} from './types';

const BASE = 'https://places.googleapis.com/v1';
const BACKOFF_MS = [100, 400, 1600];
const MAX_REVIEWS = 5;

type Endpoint = 'searchText' | 'searchNearby' | 'details' | 'reviews';

interface ApiLatLng {
  latitude: number;
  longitude: number;
}
const toLatLng = (p: ApiLatLng): LatLng => ({ lat: p.latitude, lng: p.longitude });
interface ApiPlace {
  id: string;
  displayName?: { text?: string; languageCode?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  businessStatus?: string;
  types?: string[];
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  googleMapsUri?: string;
  addressComponents?: { longText?: string; shortText?: string; types?: string[] }[];
  location?: ApiLatLng;
}
const STATUSES: readonly string[] = ['OPERATIONAL', 'CLOSED_TEMPORARILY', 'CLOSED_PERMANENTLY'];

/** Maps a raw Places API (New) place body to our PlaceDetails shape. */
export function mapPlaceDetails(p: ApiPlace): PlaceDetails {
  return {
    id: p.id,
    displayName: p.displayName?.text ?? '',
    formattedAddress: p.formattedAddress ?? null,
    nationalPhoneNumber: p.nationalPhoneNumber ?? null,
    websiteUri: p.websiteUri ?? null,
    rating: p.rating ?? null,
    userRatingCount: p.userRatingCount ?? null,
    businessStatus:
      p.businessStatus && STATUSES.includes(p.businessStatus)
        ? (p.businessStatus as PlaceDetails['businessStatus'])
        : null,
    types: p.types ?? [],
    regularOpeningHours: p.regularOpeningHours
      ? { weekdayDescriptions: p.regularOpeningHours.weekdayDescriptions ?? [] }
      : null,
    googleMapsUri: p.googleMapsUri ?? null,
    addressComponents: (p.addressComponents ?? []).map((c) => ({
      longText: c.longText ?? '',
      shortText: c.shortText ?? '',
      types: c.types ?? [],
    })),
    location: p.location ? toLatLng(p.location) : null,
  };
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class GooglePlacesClient implements PlacesClient {
  constructor(
    private readonly o: {
      apiKey: string;
      usage: UsageRecorder & BudgetGuard;
      cache: PlacesCache;
      fetchImpl?: typeof fetch;
    },
  ) {}

  /** Message-only errors: never include the URL, headers or response body (key safety). */
  private fail(endpoint: Endpoint, what: string): Error {
    return new Error(`Places API ${endpoint} failed: ${what}`.split(this.o.apiKey).join('***'));
  }

  /** Budget check, request with retry on 429/5xx, then usage record. Returns null on 404. */
  private async call(
    endpoint: Endpoint,
    req: { method: 'GET' | 'POST'; path: string; fieldMask: string; body?: unknown },
    ctx?: CallCtx,
  ): Promise<unknown | null> {
    await this.o.usage.assertWithinBudget('google_places', endpoint, 1);
    const doFetch = this.o.fetchImpl ?? fetch;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(`${BASE}${req.path}`, {
          method: req.method,
          headers: {
            'X-Goog-Api-Key': this.o.apiKey,
            'X-Goog-FieldMask': req.fieldMask,
            ...(req.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(req.body === undefined ? {} : { body: JSON.stringify(req.body) }),
        });
      } catch {
        throw this.fail(endpoint, 'network error');
      }
      if (res.status === 429 || res.status >= 500) {
        const delay = BACKOFF_MS[attempt];
        if (delay === undefined) throw this.fail(endpoint, `HTTP ${res.status}`);
        await sleep(delay);
        continue;
      }
      // Billed calls (including a 404 lookup) count against our budget.
      if (res.status === 404 || res.ok) {
        await this.o.usage.record({
          provider: 'google_places',
          endpoint,
          units: 1,
          costUsd: estimateCostUsd('google_places', endpoint, 1),
          campaignId: ctx?.campaignId ?? null,
        });
      }
      if (res.status === 404) return null;
      if (!res.ok) throw this.fail(endpoint, `HTTP ${res.status}`);
      try {
        return (await res.json()) as unknown;
      } catch {
        throw this.fail(endpoint, 'invalid JSON response');
      }
    }
  }

  async textSearch(
    r: { textQuery: string; regionCode: string; pageToken?: string },
    ctx?: CallCtx,
  ): Promise<PlaceIdPage> {
    const json = (await this.call(
      'searchText',
      {
        method: 'POST',
        path: '/places:searchText',
        fieldMask: 'places.id,nextPageToken',
        body: {
          textQuery: r.textQuery,
          regionCode: r.regionCode,
          pageSize: 20,
          ...(r.pageToken ? { pageToken: r.pageToken } : {}),
        },
      },
      ctx,
    )) as { places?: { id: string }[]; nextPageToken?: string } | null;
    return {
      placeIds: (json?.places ?? []).map((p) => p.id),
      nextPageToken: json?.nextPageToken ?? null,
    };
  }

  async nearbySearch(
    r: { center: LatLng; radiusM: number; includedTypes: string[]; regionCode: string },
    ctx?: CallCtx,
  ): Promise<string[]> {
    const json = (await this.call(
      'searchNearby',
      {
        method: 'POST',
        path: '/places:searchNearby',
        fieldMask: 'places.id',
        body: {
          includedTypes: r.includedTypes,
          maxResultCount: 20,
          locationRestriction: {
            circle: {
              center: { latitude: r.center.lat, longitude: r.center.lng },
              radius: r.radiusM,
            },
          },
          regionCode: r.regionCode,
        },
      },
      ctx,
    )) as { places?: { id: string }[] } | null;
    return (json?.places ?? []).map((p) => p.id);
  }

  async details(placeId: string, ctx?: CallCtx): Promise<PlaceDetails | null> {
    const cached = await this.o.cache.get(placeId, 'details');
    if (cached) return cached as PlaceDetails;
    const json = (await this.call(
      'details',
      {
        method: 'GET',
        path: `/places/${encodeURIComponent(placeId)}`,
        fieldMask: DETAILS_FIELD_MASK,
      },
      ctx,
    )) as ApiPlace | null;
    if (!json) return null;
    const mapped = mapPlaceDetails(json);
    await this.o.cache.set(placeId, 'details', mapped);
    return mapped;
  }

  async reviews(placeId: string, ctx?: CallCtx): Promise<PlaceReviewSnippet[]> {
    const cached = await this.o.cache.get(placeId, 'reviews');
    if (cached) return cached as PlaceReviewSnippet[];
    const json = (await this.call(
      'reviews',
      { method: 'GET', path: `/places/${encodeURIComponent(placeId)}`, fieldMask: 'reviews' },
      ctx,
    )) as { reviews?: { text?: { text?: string }; rating?: number }[] } | null;
    const out: PlaceReviewSnippet[] = (json?.reviews ?? [])
      .slice(0, MAX_REVIEWS)
      .map((rv) => ({ text: rv.text?.text ?? '', rating: rv.rating ?? null }));
    if (json) await this.o.cache.set(placeId, 'reviews', out);
    return out;
  }

  async resolveLocation(
    query: string,
    regionCode: string,
    ctx?: CallCtx,
  ): Promise<ResolvedLocation | null> {
    const json = (await this.call(
      'searchText',
      {
        method: 'POST',
        path: '/places:searchText',
        fieldMask: 'places.location,places.viewport',
        body: { textQuery: query, includedType: 'locality', regionCode, pageSize: 1 },
      },
      ctx,
    )) as {
      places?: { location?: ApiLatLng; viewport?: { low: ApiLatLng; high: ApiLatLng } }[];
    } | null;
    const place = json?.places?.[0];
    if (!place?.location) return null;
    return {
      center: toLatLng(place.location),
      viewport: place.viewport
        ? { low: toLatLng(place.viewport.low), high: toLatLng(place.viewport.high) }
        : null,
    };
  }
}
