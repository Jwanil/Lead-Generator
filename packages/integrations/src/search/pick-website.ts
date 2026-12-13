/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 11 implements this */
import type { WebsiteKind } from '@leadgen/core/dedupe';
import { NotImplementedError } from '../not-implemented';
import type { SearchResult } from './types';

export function pickWebsiteCandidate(
  results: SearchResult[],
  business: { name: string; city: string | null },
): { url: string; kind: WebsiteKind } | null {
  throw new NotImplementedError('pickWebsiteCandidate');
}
