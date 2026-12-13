import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../testing/msw';
import { PoliteSiteFetcher } from './polite-fetcher';
import { botUserAgent } from './types';

const UA = botUserAgent('https://leadgen.example/bot');

function clock() {
  const c = { t: 1_000_000, sleeps: [] as number[] };
  return {
    c,
    now: () => c.t,
    sleep: async (ms: number) => {
      c.sleeps.push(ms);
      c.t += ms;
    },
  };
}
function fetcher(extra: Partial<ConstructorParameters<typeof PoliteSiteFetcher>[0]> = {}) {
  const k = clock();
  return { k, f: new PoliteSiteFetcher({ userAgent: UA, now: k.now, sleep: k.sleep, ...extra }) };
}
const html = (body: string) =>
  new HttpResponse(`<html><body>${body}</body></html>`, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
const noRobots = http.get('https://*/robots.txt', () => new HttpResponse(null, { status: 404 }));

describe('PoliteSiteFetcher robots.txt', () => {
  it('fetches robots.txt first with the bot user agent', async () => {
    const seen: { path: string; ua: string | null }[] = [];
    server.use(
      http.get('https://a.example/*', ({ request }) => {
        const path = new URL(request.url).pathname;
        seen.push({ path, ua: request.headers.get('user-agent') });
        return path === '/robots.txt' ? new HttpResponse(null, { status: 404 }) : html('hi');
      }),
    );
    const { f } = fetcher();
    const r = await f.fetchSite('https://a.example/', { maxPages: 10 });
    expect(r.status).toBe('ok');
    expect(seen[0]?.path).toBe('/robots.txt');
    expect(seen.every((s) => s.ua === UA)).toBe(true);
  });

  it('returns robots_blocked and fetches nothing else when / is disallowed', async () => {
    for (const agent of ['LeadGenAuditBot', '*']) {
      const paths: string[] = [];
      server.use(
        http.get('https://b.example/*', ({ request }) => {
          paths.push(new URL(request.url).pathname);
          return new HttpResponse(`User-agent: ${agent}\nDisallow: /\n`);
        }),
      );
      const { f } = fetcher();
      const r = await f.fetchSite('https://b.example/', { maxPages: 10 });
      expect(r.status).toBe('robots_blocked');
      expect(r.pages).toEqual([]);
      expect(paths).toEqual(['/robots.txt']);
      server.resetHandlers();
    }
  });

  it('skips Disallow paths and honours Crawl-delay', async () => {
    const paths: string[] = [];
    server.use(
      http.get('https://c.example/*', ({ request }) => {
        const p = new URL(request.url).pathname;
        paths.push(p);
        if (p === '/robots.txt')
          return new HttpResponse('User-agent: *\nDisallow: /private\nCrawl-delay: 5\n');
        return html('<a href="/private">p</a><a href="/contact">c</a>');
      }),
    );
    const { f, k } = fetcher();
    const r = await f.fetchSite('https://c.example/', { maxPages: 10 });
    expect(paths).not.toContain('/private');
    expect(r.pages.map((p) => new URL(p.url).pathname).sort()).toEqual(['/', '/contact']);
    expect(k.c.sleeps.length).toBeGreaterThan(0);
    expect(k.c.sleeps.every((s) => s === 5000)).toBe(true);
  });
});

describe('PoliteSiteFetcher rate limiting', () => {
  it('waits at least 1000 ms between requests to the same host', async () => {
    server.use(
      noRobots,
      http.get('https://d.example/*', () => html('<a href="/contact">c</a><a href="/about">a</a>')),
    );
    const { f, k } = fetcher();
    const r = await f.fetchSite('https://d.example/', { maxPages: 10 });
    expect(r.pages).toHaveLength(3);
    // robots + 3 pages = 4 requests, so 3 waits
    expect(k.c.sleeps).toEqual([1000, 1000, 1000]);
  });

  it('does not delay requests to a different host', async () => {
    server.use(
      noRobots,
      http.get('https://*.example/', () => html('x')),
    );
    const { f, k } = fetcher();
    await f.fetchSite('https://e1.example/', { maxPages: 1 });
    const before = k.c.sleeps.length;
    await f.fetchSite('https://e2.example/', { maxPages: 1 });
    // second site: only its own robots -> page wait, none from the first host
    expect(k.c.sleeps.length - before).toBe(1);
  });
});

describe('PoliteSiteFetcher page selection', () => {
  it('follows same-host links only, prioritising contact-like paths, up to maxPages', async () => {
    const paths: string[] = [];
    server.use(
      noRobots,
      http.get('https://f.example/*', ({ request }) => {
        const p = new URL(request.url).pathname;
        paths.push(p);
        if (p === '/')
          return html(
            '<a href="/blog/1">b</a><a href="/blog/2">b</a><a href="https://other.example/contact">x</a>' +
              '<a href="/services">s</a><a href="/contact">c</a><a href="/menu.pdf">m</a><a href="mailto:a@f.example">m</a>',
          );
        return html('page');
      }),
    );
    const { f } = fetcher();
    const r = await f.fetchSite('https://f.example/', { maxPages: 3 });
    expect(r.pages.map((p) => new URL(p.url).pathname)).toEqual(['/', '/services', '/contact']);
    expect(paths.some((p) => p.endsWith('.pdf'))).toBe(false);
    expect(r.pdfLinks).toEqual(['https://f.example/menu.pdf']);
  });

  it('skips non-HTML content types', async () => {
    server.use(
      noRobots,
      http.get('https://g.example/', () => html('<a href="/about">a</a>')),
      http.get(
        'https://g.example/about',
        () => new HttpResponse('{}', { headers: { 'content-type': 'application/json' } }),
      ),
    );
    const { f } = fetcher();
    const r = await f.fetchSite('https://g.example/', { maxPages: 10 });
    expect(r.pages).toHaveLength(1);
  });

  it('caps page bodies at 2 MB', async () => {
    server.use(
      noRobots,
      http.get('https://h.example/', () => html('x'.repeat(3 * 1024 * 1024))),
    );
    const { f } = fetcher();
    const r = await f.fetchSite('https://h.example/', { maxPages: 1 });
    expect(r.pages[0]?.html.length).toBeLessThanOrEqual(2 * 1024 * 1024);
  });
});

describe('PoliteSiteFetcher errors and TLS', () => {
  it('maps a DNS failure to unreachable', async () => {
    const { f } = fetcher({
      fetchImpl: async () => {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
        });
      },
    });
    const r = await f.fetchSite('https://nope.example/', { maxPages: 5 });
    expect(r.status).toBe('unreachable');
    expect(r.pages).toEqual([]);
  });

  it('maps a timeout on the start URL to unreachable', async () => {
    const { f } = fetcher({
      timeoutMs: 20,
      fetchImpl: (_u, init) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () =>
            rej(new DOMException('timed out', 'TimeoutError')),
          );
        }),
    });
    const r = await f.fetchSite('https://slow.example/', { maxPages: 5 });
    expect(r.status).toBe('unreachable');
  });

  it('records https = true when http redirects to https', async () => {
    server.use(
      http.get('http://i.example/robots.txt', () => new HttpResponse(null, { status: 404 })),
      http.get('http://i.example/', () => HttpResponse.redirect('https://i.example/', 301)),
      noRobots,
      http.get('https://i.example/', () => html('secure')),
    );
    const { f } = fetcher();
    const r = await f.fetchSite('http://i.example/', { maxPages: 2 });
    expect(r.status).toBe('ok');
    expect(r.tls).toEqual({ https: true, certValid: true });
    expect(r.pages[0]?.finalUrl).toBe('https://i.example/');
  });

  it('records https = false for an http-only site', async () => {
    server.use(
      http.get('http://j.example/robots.txt', () => new HttpResponse(null, { status: 404 })),
      http.get('http://j.example/', () => html('plain')),
    );
    const { f } = fetcher();
    const r = await f.fetchSite('http://j.example/', { maxPages: 2 });
    expect(r.tls).toEqual({ https: false, certValid: null });
  });

  it('maps a certificate error to certValid = false', async () => {
    const { f } = fetcher({
      fetchImpl: async () => {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('certificate has expired'), {
            code: 'CERT_HAS_EXPIRED',
          }),
        });
      },
    });
    const r = await f.fetchSite('https://expired.example/', { maxPages: 5 });
    expect(r.status).toBe('unreachable');
    expect(r.tls).toEqual({ https: true, certValid: false });
  });

  it('also maps a top-level cert error code', async () => {
    const { f } = fetcher({
      fetchImpl: async () => {
        throw Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' });
      },
    });
    const r = await f.fetchSite('https://expired.example/', { maxPages: 5 });
    expect(r.tls.certValid).toBe(false);
  });
});

const brokenResponse = (contentType: string) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('<html>'));
        c.error(new Error('connection reset'));
      },
    }),
    { status: 200, headers: { 'content-type': contentType } },
  );
const okHtml = (body: string) =>
  new Response(`<html><body>${body}</body></html>`, {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });
const notFound = () => new Response(null, { status: 404 });
const pathOf = (input: string | URL) => new URL(String(input)).pathname;

describe('PoliteSiteFetcher body-phase failures', () => {
  it('treats a robots.txt body failure like a robots fetch failure (unreachable)', async () => {
    const fetchImpl = (async (input: string | URL) =>
      pathOf(input) === '/robots.txt'
        ? brokenResponse('text/plain')
        : okHtml('hi')) as typeof fetch;
    const { f } = fetcher({ fetchImpl });
    const r = await f.fetchSite('https://rb.example/', { maxPages: 5 });
    expect(r.status).toBe('unreachable');
    expect(r.pages).toEqual([]);
  });

  it('returns unreachable when the start page body fails', async () => {
    const fetchImpl = (async (input: string | URL) =>
      pathOf(input) === '/robots.txt' ? notFound() : brokenResponse('text/html')) as typeof fetch;
    const { f } = fetcher({ fetchImpl });
    const r = await f.fetchSite('https://sb.example/', { maxPages: 5 });
    expect(r.status).toBe('unreachable');
    expect(r.pages).toEqual([]);
  });

  it('skips a later page whose body fails and keeps the rest', async () => {
    const fetchImpl = (async (input: string | URL) => {
      const p = pathOf(input);
      if (p === '/robots.txt') return notFound();
      if (p === '/contact') return brokenResponse('text/html');
      return okHtml('<a href="/contact">c</a><a href="/about">a</a>');
    }) as typeof fetch;
    const { f } = fetcher({ fetchImpl });
    const r = await f.fetchSite('https://lb.example/', { maxPages: 5 });
    expect(r.status).toBe('ok');
    expect(r.pages.map((p) => new URL(p.url).pathname).sort()).toEqual(['/', '/about']);
  });
});

describe('PoliteSiteFetcher crawl-delay clamp', () => {
  it('clamps an honoured Crawl-delay to 30 seconds', async () => {
    server.use(
      http.get('https://hd.example/*', ({ request }) =>
        new URL(request.url).pathname === '/robots.txt'
          ? new HttpResponse('User-agent: *\nCrawl-delay: 86400\n')
          : html('<a href="/contact">c</a>'),
      ),
    );
    const { f, k } = fetcher();
    const r = await f.fetchSite('https://hd.example/', { maxPages: 5 });
    expect(r.status).toBe('ok');
    expect(k.c.sleeps.length).toBeGreaterThan(0);
    expect(Math.max(...k.c.sleeps)).toBe(30000);
  });
});
