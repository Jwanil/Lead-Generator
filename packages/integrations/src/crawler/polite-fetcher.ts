/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 12 implements this */
import { NotImplementedError } from '../not-implemented';
import type { CrawlResult, SiteFetcher } from './types';

export class PoliteSiteFetcher implements SiteFetcher {
  constructor(
    private readonly o: {
      userAgent: string;
      /** default 1000 */
      minIntervalMs?: number;
      /** default 15000 */
      timeoutMs?: number;
      fetchImpl?: typeof fetch;
      now?: () => number;
      sleep?: (ms: number) => Promise<void>;
    },
  ) {}
  async fetchSite(startUrl: string, o: { maxPages: number }): Promise<CrawlResult> {
    throw new NotImplementedError('PoliteSiteFetcher.fetchSite');
  }
}
