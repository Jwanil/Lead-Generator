import { describe, expect, it } from 'vitest';
import { FixtureSiteFetcher } from './fixture-fetcher';
import { FIXTURE_SITES } from './fixtures/sites';

const text = async (host: string) => {
  const r = await new FixtureSiteFetcher().fetchSite(`https://${host}/`, { maxPages: 10 });
  return { r, all: r.pages.map((p) => p.html).join('\n') };
};

describe('FixtureSiteFetcher', () => {
  it('serves an old WordPress + jQuery site with copyright 2019', async () => {
    const { r, all } = await text('old-wp.example');
    expect(r.status).toBe('ok');
    expect(all).toMatch(/wp-content/);
    expect(all).toMatch(/jquery-1\./i);
    expect(all).toMatch(/2019/);
    expect(r.tls.https).toBe(true);
  });
  it('serves an http-only site', async () => {
    const r = await new FixtureSiteFetcher().fetchSite('http://httponly.example/', { maxPages: 5 });
    expect(r.status).toBe('ok');
    expect(r.tls).toEqual({ https: false, certValid: null });
  });
  it('serves a Practo booking widget site (IN)', async () => {
    expect((await text('practo-clinic.example')).all).toMatch(/practo\.com/);
  });
  it('serves UPI and Razorpay links (IN)', async () => {
    const { all } = await text('upi-shop.example');
    expect(all).toMatch(/upi:\/\/pay/);
    expect(all).toMatch(/razorpay\.com/);
  });
  it('serves a PDF-form-only site and records the pdf link', async () => {
    const { r } = await text('pdf-form.example');
    expect(r.pdfLinks.length).toBeGreaterThan(0);
  });
  it('serves a US site with a Housecall Pro scheduler', async () => {
    expect((await text('austin-plumbing.example')).all).toMatch(/housecallpro\.com/);
  });
  it('returns robots_blocked for a site whose robots.txt blocks everything', async () => {
    const { r } = await text('blocked.example');
    expect(r.status).toBe('robots_blocked');
    expect(r.pages).toEqual([]);
  });
  it('returns unreachable for an unknown host', async () => {
    const r = await new FixtureSiteFetcher().fetchSite('https://unknown.example/', { maxPages: 5 });
    expect(r.status).toBe('unreachable');
  });
  it('honours custom sites and maxPages, and follows same-host links', async () => {
    const f = new FixtureSiteFetcher({
      sites: {
        'x.example': {
          '/': '<a href="/contact">c</a><a href="/about">a</a>',
          '/contact': 'c',
          '/about': 'a',
        },
      },
    });
    const r = await f.fetchSite('https://x.example/', { maxPages: 2 });
    expect(r.pages).toHaveLength(2);
  });
  it('exposes fixtures for every scenario', () => {
    expect(Object.keys(FIXTURE_SITES).length).toBeGreaterThanOrEqual(7);
  });
});
