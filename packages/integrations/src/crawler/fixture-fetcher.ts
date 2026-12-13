/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 12 implements this */
import { NotImplementedError } from '../not-implemented';
import type { CrawlResult, SiteFetcher } from './types';

export class FixtureSiteFetcher implements SiteFetcher {
  /** sites: host → path → html */
  constructor(private readonly o: { sites?: Record<string, Record<string, string>> } = {}) {}
  async fetchSite(startUrl: string, o: { maxPages: number }): Promise<CrawlResult> {
    throw new NotImplementedError('FixtureSiteFetcher.fetchSite');
  }
}
