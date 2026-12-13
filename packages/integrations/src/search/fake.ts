/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 11 implements this */
import { NotImplementedError } from '../not-implemented';
import type { CallCtx } from '../places/types';
import type { SearchProvider, SearchResult } from './types';

export class FakeSearchProvider implements SearchProvider {
  readonly name = 'fake' as const;
  constructor(private readonly o: { results?: Record<string, SearchResult[]> } = {}) {}
  async search(
    q: string,
    o: { country: string; count?: number },
    ctx?: CallCtx,
  ): Promise<SearchResult[]> {
    throw new NotImplementedError('FakeSearchProvider.search');
  }
}
