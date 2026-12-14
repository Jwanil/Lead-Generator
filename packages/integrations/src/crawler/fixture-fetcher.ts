import robotsParser from 'robots-parser';
import { FIXTURE_SITES } from './fixtures/sites';
import { extractLinks, pickNext } from './polite-fetcher';
import type { CrawlResult, FetchedPage, SiteFetcher } from './types';

const FIXTURE_FETCHED_AT = new Date('2026-01-01T00:00:00.000Z');

/** Serves canned sites (host → path → html) with the same page selection rules as the real crawler. */
export class FixtureSiteFetcher implements SiteFetcher {
  constructor(private readonly o: { sites?: Record<string, Record<string, string>> } = {}) {}

  async fetchSite(startUrl: string, o: { maxPages: number }): Promise<CrawlResult> {
    const sites = this.o.sites ?? FIXTURE_SITES;
    const empty = (https: boolean): CrawlResult => ({
      status: 'unreachable',
      startUrl,
      pages: [],
      tls: { https, certValid: https ? true : null },
      pdfLinks: [],
    });
    let start: URL;
    try {
      start = new URL(startUrl);
    } catch {
      return empty(false);
    }
    const https = start.protocol === 'https:';
    const site = sites[start.hostname.toLowerCase()];
    if (!site) return empty(https);

    const robotsTxt = site['/robots.txt'];
    const robots = robotsTxt ? robotsParser(`${start.origin}/robots.txt`, robotsTxt) : undefined;
    const allowed = (u: string) => robots?.isAllowed(u, 'LeadGenAuditBot') !== false;
    if (!allowed(start.href)) return { ...empty(https), status: 'robots_blocked' };

    const first = start.pathname === '' ? '/' : start.pathname;
    const firstUrl = new URL(first, start.origin).href;
    const queue = [firstUrl];
    const visited = new Set<string>();
    const pages: FetchedPage[] = [];
    const pdfs: string[] = [];
    while (pages.length < o.maxPages) {
      const next = pickNext(queue, visited);
      if (!next) break;
      visited.add(next);
      const u = new URL(next);
      const html = site[u.pathname];
      if (html === undefined || !allowed(next)) continue;
      pages.push({
        url: next,
        finalUrl: next,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        html,
        fetchedAt: FIXTURE_FETCHED_AT,
      });
      const links = extractLinks(html, next);
      for (const l of links.pages) if (!queue.includes(l)) queue.push(l);
      for (const p of links.pdfs) if (!pdfs.includes(p)) pdfs.push(p);
    }
    if (pages.length === 0) return empty(https);
    return {
      status: 'ok',
      startUrl,
      pages,
      tls: { https, certValid: https ? true : null },
      pdfLinks: pdfs,
    };
  }
}
