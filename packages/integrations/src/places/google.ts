/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 10 implements this */
import type { LatLng } from '@leadgen/core/geo';
import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import { NotImplementedError } from '../not-implemented';
import type {
  CallCtx,
  PlaceDetails,
  PlaceIdPage,
  PlaceReviewSnippet,
  PlacesCache,
  PlacesClient,
  ResolvedLocation,
} from './types';

export class GooglePlacesClient implements PlacesClient {
  constructor(
    private readonly o: {
      apiKey: string;
      usage: UsageRecorder & BudgetGuard;
      cache: PlacesCache;
      fetchImpl?: typeof fetch;
    },
  ) {}
  async textSearch(
    r: { textQuery: string; regionCode: string; pageToken?: string },
    ctx?: CallCtx,
  ): Promise<PlaceIdPage> {
    throw new NotImplementedError('GooglePlacesClient.textSearch');
  }
  async nearbySearch(
    r: { center: LatLng; radiusM: number; includedTypes: string[]; regionCode: string },
    ctx?: CallCtx,
  ): Promise<string[]> {
    throw new NotImplementedError('GooglePlacesClient.nearbySearch');
  }
  async details(placeId: string, ctx?: CallCtx): Promise<PlaceDetails | null> {
    throw new NotImplementedError('GooglePlacesClient.details');
  }
  async reviews(placeId: string, ctx?: CallCtx): Promise<PlaceReviewSnippet[]> {
    throw new NotImplementedError('GooglePlacesClient.reviews');
  }
  async resolveLocation(
    query: string,
    regionCode: string,
    ctx?: CallCtx,
  ): Promise<ResolvedLocation | null> {
    throw new NotImplementedError('GooglePlacesClient.resolveLocation');
  }
}
