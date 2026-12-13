/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 10 implements this (fixtures in places/fixtures) */
import type { LatLng } from '@leadgen/core/geo';
import { NotImplementedError } from '../not-implemented';
import type {
  CallCtx,
  FakePlacesFixtures,
  PlaceDetails,
  PlaceIdPage,
  PlaceReviewSnippet,
  PlacesClient,
  ResolvedLocation,
} from './types';

export class FakePlacesClient implements PlacesClient {
  constructor(private readonly o: { fixtures?: FakePlacesFixtures } = {}) {}
  async textSearch(
    r: { textQuery: string; regionCode: string; pageToken?: string },
    ctx?: CallCtx,
  ): Promise<PlaceIdPage> {
    throw new NotImplementedError('FakePlacesClient.textSearch');
  }
  async nearbySearch(
    r: { center: LatLng; radiusM: number; includedTypes: string[]; regionCode: string },
    ctx?: CallCtx,
  ): Promise<string[]> {
    throw new NotImplementedError('FakePlacesClient.nearbySearch');
  }
  async details(placeId: string, ctx?: CallCtx): Promise<PlaceDetails | null> {
    throw new NotImplementedError('FakePlacesClient.details');
  }
  async reviews(placeId: string, ctx?: CallCtx): Promise<PlaceReviewSnippet[]> {
    throw new NotImplementedError('FakePlacesClient.reviews');
  }
  async resolveLocation(
    query: string,
    regionCode: string,
    ctx?: CallCtx,
  ): Promise<ResolvedLocation | null> {
    throw new NotImplementedError('FakePlacesClient.resolveLocation');
  }
}
