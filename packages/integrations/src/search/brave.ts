/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 11 implements this */
import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import { NotImplementedError } from '../not-implemented';
import type { CallCtx } from '../places/types';
import type { SearchProvider, SearchResult } from './types';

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
    throw new NotImplementedError('BraveSearchProvider.search');
  }
}
