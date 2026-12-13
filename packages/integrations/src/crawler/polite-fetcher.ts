import * as cheerio from 'cheerio';
import robotsParser from 'robots-parser';
import type { CrawlResult, FetchedPage, SiteFetcher } from './types';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const MAX_CRAWL_DELAY_S = 30;
const PRIORITY_PATH = /contact|about|book|appointment|services|menu|shop|order|quote/i;
const SKIP_EXT =
  /\.(?:jpe?g|png|gif|webp|svg|ico|css|js|mjs|json|xml|zip|mp[34]|avi|mov|woff2?|ttf)$/i;
const CERT_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_UNTRUSTED',
  'CERT_REVOKED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

const hostKey = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, '');

/** Walks error + cause chain looking for a TLS certificate error code. */
function isCertError(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && CERT_CODES.has(code)) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Same-host page candidates and .pdf links from one HTML page. Pure; shared with the fixture fetcher. */
export function extractLinks(html: string, baseUrl: string): { pages: string[]; pdfs: string[] } {
  const base = new URL(baseUrl);
  const pages: string[] = [];
  const pdfs: string[] = [];
  const $ = cheerio.load(html);
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let u: URL;
    try {
      u = new URL(href, base);
    } catch {
      return;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    u.hash = '';
    if (/\.pdf$/i.test(u.pathname)) {
      if (!pdfs.includes(u.href)) pdfs.push(u.href);
      return;
    }
    if (hostKey(u) !== hostKey(base) || SKIP_EXT.test(u.pathname)) return;
    if (!pages.includes(u.href)) pages.push(u.href);
  });
  return { pages, pdfs };
}

/** Picks the next unvisited candidate: contact-like paths first, then discovery order. */
export function pickNext(queue: string[], visited: Set<string>): string | undefined {
  const open = queue.filter((u) => !visited.has(u));
  return open.find((u) => PRIORITY_PATH.test(new URL(u).pathname)) ?? open[0];
}

/** Reads at most MAX_BODY_BYTES. Returns null if the body read fails (timeout abort, connection reset). */
async function readBody(res: Response): Promise<string | null> {
  try {
    return await readCapped(res);
  } catch {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_BODY_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = MAX_BODY_BYTES - total;
    const chunk = value.length > room ? value.subarray(0, room) : value;
    chunks.push(chunk);
    total += chunk.length;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

type GetResult =
  { kind: 'ok'; res: Response; finalUrl: string } | { kind: 'cert' } | { kind: 'error' };

export class PoliteSiteFetcher implements SiteFetcher {
  private readonly lastRequest = new Map<string, number>();
  private readonly intervals = new Map<string, number>();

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

  private get minInterval() {
    return this.o.minIntervalMs ?? 1000;
  }
  private now() {
    return (this.o.now ?? Date.now)();
  }
  private async sleep(ms: number) {
    await (this.o.sleep ?? ((n) => new Promise<void>((r) => setTimeout(r, n))))(ms);
  }

  /** Waits so requests to the same host are at least the host's interval apart. */
  private async throttle(host: string) {
    const last = this.lastRequest.get(host);
    const interval = this.intervals.get(host) ?? this.minInterval;
    if (last !== undefined) {
      const wait = interval - (this.now() - last);
      if (wait > 0) await this.sleep(wait);
    }
    this.lastRequest.set(host, this.now());
  }

  /** One throttled GET, following up to MAX_REDIRECTS redirects (each hop throttled per host). */
  private async get(url: string, allowHostChange: boolean): Promise<GetResult> {
    const doFetch = this.o.fetchImpl ?? fetch;
    const startHost = hostKey(new URL(url));
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const u = new URL(current);
      if (!allowHostChange && hostKey(u) !== startHost) return { kind: 'error' };
      await this.throttle(u.host);
      let res: Response;
      try {
        res = await doFetch(current, {
          redirect: 'manual',
          headers: {
            'user-agent': this.o.userAgent,
            accept: 'text/html,text/plain;q=0.9,*/*;q=0.1',
          },
          signal: AbortSignal.timeout(this.o.timeoutMs ?? 15000),
        });
      } catch (err) {
        return isCertError(err) ? { kind: 'cert' } : { kind: 'error' };
      }
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        await res.body?.cancel().catch(() => undefined);
        try {
          current = new URL(loc, current).href;
        } catch {
          return { kind: 'error' };
        }
        continue;
      }
      return { kind: 'ok', res, finalUrl: current };
    }
    return { kind: 'error' };
  }

  async fetchSite(startUrl: string, o: { maxPages: number }): Promise<CrawlResult> {
    const result: CrawlResult = {
      status: 'unreachable',
      startUrl,
      pages: [],
      tls: { https: false, certValid: null },
      pdfLinks: [],
    };
    let start: URL;
    try {
      start = new URL(startUrl);
    } catch {
      return result;
    }
    if (start.protocol !== 'http:' && start.protocol !== 'https:') return result;
    const unreachable = (cert: boolean): CrawlResult => ({
      ...result,
      tls: { https: start.protocol === 'https:', certValid: cert ? false : null },
    });

    // robots.txt first. Its final URL tells us the canonical origin (http -> https, www).
    const rr = await this.get(`${start.origin}/robots.txt`, true);
    if (rr.kind === 'cert') return unreachable(true);
    if (rr.kind === 'error') return unreachable(false);
    const origin = new URL(rr.finalUrl).origin;
    const robotsStatus = rr.res.status;
    let robotsTxt = '';
    if (robotsStatus >= 200 && robotsStatus < 300) {
      const body = await readBody(rr.res);
      if (body === null) return unreachable(false);
      robotsTxt = body;
    } else await rr.res.body?.cancel().catch(() => undefined);
    if (robotsStatus >= 500) return { ...result, status: 'robots_blocked' };
    const botToken = this.o.userAgent.split(/[\s/]/)[0] ?? this.o.userAgent;
    const robots = robotsParser(`${origin}/robots.txt`, robotsTxt);
    const allowed = (u: string) => robots.isAllowed(u, botToken) !== false;
    const delay = robots.getCrawlDelay(botToken);
    if (delay !== undefined && delay > 0) {
      this.intervals.set(
        new URL(origin).host,
        Math.max(this.minInterval, Math.min(delay, MAX_CRAWL_DELAY_S) * 1000),
      );
    }

    const first = new URL(start.pathname + start.search, origin).href;
    if (!allowed(first)) return { ...result, status: 'robots_blocked' };

    const visited = new Set<string>();
    const queue: string[] = [first];
    const pdfs: string[] = [];
    const pages: FetchedPage[] = [];
    let https = false;
    let certValid: boolean | null = null;
    let startFailed = false;

    while (pages.length < o.maxPages) {
      const next = pickNext(queue, visited);
      if (!next) break;
      visited.add(next);
      const isStart = pages.length === 0 && next === first;
      if (!isStart && !allowed(next)) continue;
      const g = await this.get(next, isStart);
      if (g.kind !== 'ok') {
        if (isStart) {
          return unreachable(g.kind === 'cert');
        }
        continue;
      }
      const { res, finalUrl } = g;
      const ct = res.headers.get('content-type') ?? '';
      if (isStart) {
        https = new URL(finalUrl).protocol === 'https:';
        certValid = https ? true : null;
        startFailed = res.status >= 400;
      }
      if (res.status >= 400 || !/html/i.test(ct)) {
        await res.body?.cancel().catch(() => undefined);
        if (isStart && startFailed) break;
        continue;
      }
      const html = await readBody(res);
      if (html === null) {
        if (isStart) return unreachable(false);
        continue;
      }
      pages.push({
        url: next,
        finalUrl,
        status: res.status,
        contentType: ct,
        html,
        fetchedAt: new Date(this.now()),
      });
      const links = extractLinks(html, finalUrl);
      for (const l of links.pages) if (!queue.includes(l)) queue.push(l);
      for (const p of links.pdfs) if (!pdfs.includes(p)) pdfs.push(p);
    }

    if (startFailed) return unreachable(false);
    return {
      status: 'ok',
      startUrl,
      pages,
      tls: { https, certValid },
      pdfLinks: pdfs,
    };
  }
}
