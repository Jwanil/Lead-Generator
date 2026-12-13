import type { SearchProvider, SearchResult } from './types';

export class FakeSearchProvider implements SearchProvider {
  readonly name = 'fake' as const;
  constructor(private readonly o: { results?: Record<string, SearchResult[]> } = {}) {}
  async search(q: string, o: { country: string; count?: number }): Promise<SearchResult[]> {
    const all = this.o.results?.[q] ?? [];
    return all.slice(0, o.count ?? 10).map((r) => ({ ...r }));
  }
}
