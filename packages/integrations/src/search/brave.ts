import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import type { CallCtx } from '../places/types';
import { fetchWithRetry } from './http';
import type { SearchProvider, SearchResult } from './types';

const ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';

interface BraveResponse {
  web?: { results?: { url?: string; title?: string; description?: string }[] };
}

export class BraveSearchProvider implements SearchProvider {
  readonly name = 'brave' as const;
  constructor(
    private readonly o: {
      apiKey: string;
      usage: UsageRecorder & BudgetGuard;
      fetchImpl?: typeof fetch;
    },
  ) {}
  async search(
    q: string,
    o: { country: string; count?: number },
    ctx?: CallCtx,
  ): Promise<SearchResult[]> {
    await this.o.usage.assertWithinBudget('brave', 'web', 1);
    const params = new URLSearchParams({
      q,
      country: o.country,
      count: String(o.count ?? 10),
    });
    const res = await fetchWithRetry(this.o.fetchImpl ?? fetch, `${ENDPOINT}?${params}`, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': this.o.apiKey },
    });
    if (!res.ok) throw new Error(`Brave search failed: HTTP ${res.status}`);
    const json = (await res.json()) as BraveResponse;
    await this.o.usage.record({
      provider: 'brave',
      endpoint: 'web',
      units: 1,
      costUsd: 0,
      campaignId: ctx?.campaignId ?? null,
    });
    return (json.web?.results ?? [])
      .filter((r) => r.url)
      .map((r) => ({ url: r.url as string, title: r.title ?? '', snippet: r.description ?? '' }));
  }
}
