/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 3 implements these */
// Task 2 stub. Task 3 replaces the bodies, not the signatures.
import type { FieldSource } from '../domain';

export const FUZZY_THRESHOLD = 0.85;
/** Task 3 fills in the host lists. */
export const SOCIAL_HOSTS: readonly string[] = [];
export const DIRECTORY_HOSTS: readonly string[] = [];

export type WebsiteKind = 'none' | 'own' | 'social' | 'directory' | 'whatsapp';

export function normaliseName(name: string): string {
  throw new Error('not implemented: normaliseName');
}

export function normaliseAddress(address: string | null): string {
  throw new Error('not implemented: normaliseAddress');
}

export function matchText(name: string, address: string | null): string {
  throw new Error('not implemented: matchText');
}

/** null for social/directory/whatsapp/google hosts */
export function normaliseDomain(urlOrHost: string | null): string | null {
  throw new Error('not implemented: normaliseDomain');
}

export function classifyWebsite(url: string | null): WebsiteKind {
  throw new Error('not implemented: classifyWebsite');
}

/** mirrors pg_trgm similarity() */
export function trigramSimilarity(a: string, b: string): number {
  throw new Error('not implemented: trigramSimilarity');
}

export interface MatchCandidates {
  byPlaceId: string | null;
  byDomain: string[];
  byPhone: string[];
  fuzzy: { companyId: string; similarity: number }[];
}
export interface MatchDecision {
  companyId: string;
  via: 'place_id' | 'domain' | 'phone' | 'fuzzy';
  similarity?: number;
}

export function decideMatch(c: MatchCandidates): MatchDecision | null {
  throw new Error('not implemented: decideMatch');
}

export interface CompanyFieldValue<T> {
  value: T | null;
  source: FieldSource | null;
}

export function mergeField<T>(
  existing: CompanyFieldValue<T>,
  incoming: CompanyFieldValue<T>,
): CompanyFieldValue<T> {
  throw new Error('not implemented: mergeField');
}
