import type { LatLng } from '@leadgen/core/geo';

export interface PlaceIdPage {
  placeIds: string[];
  nextPageToken: string | null;
}
export interface PlaceDetails {
  id: string;
  displayName: string;
  formattedAddress: string | null;
  nationalPhoneNumber: string | null;
  websiteUri: string | null;
  rating: number | null;
  userRatingCount: number | null;
  businessStatus: 'OPERATIONAL' | 'CLOSED_TEMPORARILY' | 'CLOSED_PERMANENTLY' | null;
  types: string[];
  regularOpeningHours: { weekdayDescriptions: string[] } | null;
  googleMapsUri: string | null;
  addressComponents: { longText: string; shortText: string; types: string[] }[];
  location: LatLng | null;
}
/** live only, never stored */
export interface PlaceReviewSnippet {
  text: string;
  rating: number | null;
}
export interface ResolvedLocation {
  center: LatLng;
  viewport: { low: LatLng; high: LatLng } | null;
}
export interface CallCtx {
  campaignId?: string | null;
}
export interface PlacesClient {
  textSearch(
    r: { textQuery: string; regionCode: string; pageToken?: string },
    ctx?: CallCtx,
  ): Promise<PlaceIdPage>;
  nearbySearch(
    r: { center: LatLng; radiusM: number; includedTypes: string[]; regionCode: string },
    ctx?: CallCtx,
  ): Promise<string[]>;
  /** null on 404 (place gone) */
  details(placeId: string, ctx?: CallCtx): Promise<PlaceDetails | null>;
  reviews(placeId: string, ctx?: CallCtx): Promise<PlaceReviewSnippet[]>;
  resolveLocation(
    query: string,
    regionCode: string,
    ctx?: CallCtx,
  ): Promise<ResolvedLocation | null>;
}
export const DETAILS_FIELD_MASK =
  'id,displayName,formattedAddress,nationalPhoneNumber,websiteUri,rating,userRatingCount,businessStatus,types,regularOpeningHours,googleMapsUri,addressComponents,location';
export interface FakePlacesFixtures {
  /** keyed by lower-cased textQuery */
  textSearch: Record<string, string[]>;
  nearby: string[];
  details: Record<string, PlaceDetails>;
  reviews: Record<string, PlaceReviewSnippet[]>;
}
export interface PlacesCache {
  get(placeId: string, kind: 'details' | 'reviews'): Promise<unknown | null>;
  set(placeId: string, kind: 'details' | 'reviews', v: unknown): Promise<void>;
}
