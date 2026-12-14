export const botUserAgent = (infoUrl: string) => `LeadGenAuditBot/1.0 (+${infoUrl})`;

export interface FetchedPage {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  html: string;
  fetchedAt: Date;
}
export interface CrawlResult {
  status: 'ok' | 'unreachable' | 'robots_blocked';
  startUrl: string;
  pages: FetchedPage[];
  tls: { https: boolean; certValid: boolean | null };
  pdfLinks: string[];
}
export interface SiteFetcher {
  fetchSite(startUrl: string, o: { maxPages: number }): Promise<CrawlResult>;
}
/** hasMx: null = lookup failed (unknown) */
export interface MxResolver {
  hasMx(domain: string): Promise<boolean | null>;
}
