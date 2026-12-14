import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CrawlResult, FetchedPage } from '../../crawler/types';

export const fixtureHtml = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./${name}.html`, import.meta.url)), 'utf8');

export function page(url: string, html: string): FetchedPage {
  return {
    url,
    finalUrl: url,
    status: 200,
    contentType: 'text/html',
    html,
    fetchedAt: new Date('2026-06-01T00:00:00Z'),
  };
}

export function crawlOf(
  startUrl: string,
  pages: [path: string, html: string][],
  extra: Partial<CrawlResult> = {},
): CrawlResult {
  const origin = new URL(startUrl).origin;
  return {
    status: 'ok',
    startUrl,
    pages: pages.map(([p, html]) => page(origin + p, html)),
    tls: { https: startUrl.startsWith('https:'), certValid: true },
    pdfLinks: [],
    ...extra,
  };
}
