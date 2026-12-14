/* eslint-disable @typescript-eslint/no-unused-vars -- fake keeps the PlacesClient signatures (ctx and request args are ignored) */
import type { LatLng } from '@leadgen/core/geo';
import type { BudgetGuard } from '@leadgen/core/usage';
import detailsJson from './fixtures/details.json' with { type: 'json' };
import reviewsJson from './fixtures/reviews.json' with { type: 'json' };
import textSearchJson from './fixtures/text-search.json' with { type: 'json' };
import type {
  CallCtx,
  FakePlacesFixtures,
  PlaceDetails,
  PlaceIdPage,
  PlaceReviewSnippet,
  PlacesClient,
  ResolvedLocation,
} from './types';

/** Fake data only: `FAKE_*` ids, `*.example` domains, reserved phone ranges. */
export const DEFAULT_FAKE_PLACES_FIXTURES: FakePlacesFixtures = {
  textSearch: textSearchJson as Record<string, string[]>,
  nearby: textSearchJson['dental clinics in ahmedabad, gujarat'],
  details: detailsJson as unknown as Record<string, PlaceDetails>,
  reviews: reviewsJson as Record<string, PlaceReviewSnippet[]>,
};

const FAKE_CITIES: Record<string, ResolvedLocation> = {
  'ahmedabad, gujarat': {
    center: { lat: 23.0225, lng: 72.5714 },
    viewport: { low: { lat: 22.9, lng: 72.45 }, high: { lat: 23.15, lng: 72.7 } },
  },
  'austin, tx': {
    center: { lat: 30.2672, lng: -97.7431 },
    viewport: { low: { lat: 30.1, lng: -97.95 }, high: { lat: 30.5, lng: -97.55 } },
  },
};

export class FakePlacesClient implements PlacesClient {
  private readonly f: FakePlacesFixtures;
  private readonly usage?: BudgetGuard;
  constructor(o: { fixtures?: FakePlacesFixtures; usage?: BudgetGuard } = {}) {
    this.f = o.fixtures ?? DEFAULT_FAKE_PLACES_FIXTURES;
    this.usage = o.usage;
  }
  /** Same budget gate as GooglePlacesClient, so budget stops work with fakes. Records nothing: fakes cost nothing. */
  private async guard(endpoint: 'searchText' | 'searchNearby' | 'details' | 'reviews') {
    await this.usage?.assertWithinBudget('google_places', endpoint, 1);
  }
  async textSearch(r: {
    textQuery: string;
    regionCode: string;
    pageToken?: string;
  }): Promise<PlaceIdPage> {
    await this.guard('searchText');
    const ids = this.f.textSearch[r.textQuery.trim().toLowerCase()] ?? [];
    return { placeIds: r.pageToken ? [] : [...ids], nextPageToken: null };
  }
  async nearbySearch(
    _r: { center: LatLng; radiusM: number; includedTypes: string[]; regionCode: string },
    _ctx?: CallCtx,
  ): Promise<string[]> {
    await this.guard('searchNearby');
    return [...this.f.nearby];
  }
  async details(placeId: string, _ctx?: CallCtx): Promise<PlaceDetails | null> {
    await this.guard('details');
    return this.f.details[placeId] ?? null;
  }
  async reviews(placeId: string, _ctx?: CallCtx): Promise<PlaceReviewSnippet[]> {
    await this.guard('reviews');
    return [...(this.f.reviews[placeId] ?? [])];
  }
  async resolveLocation(
    query: string,
    _regionCode?: string,
    _ctx?: CallCtx,
  ): Promise<ResolvedLocation | null> {
    await this.guard('searchText');
    return FAKE_CITIES[query.trim().toLowerCase()] ?? null;
  }
}
