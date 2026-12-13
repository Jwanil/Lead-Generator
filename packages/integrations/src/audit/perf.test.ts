import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { MemoryUsageTracker } from '@leadgen/core/usage';
import { server } from '../testing/msw';
import { FakePerformanceAuditor, LocalLighthouseAuditor, PageSpeedAuditor } from './perf';

const RUN = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const body = {
  lighthouseResult: {
    categories: {
      performance: { score: 0.456 },
      seo: { score: 0.9 },
      accessibility: { score: 1 },
      'best-practices': { score: 0.83 },
    },
  },
};

describe('PageSpeedAuditor', () => {
  it('maps category scores and records pagespeed:run', async () => {
    let seen: URL | null = null;
    server.use(
      http.get(RUN, ({ request }) => {
        seen = new URL(request.url);
        return HttpResponse.json(body);
      }),
    );
    const usage = new MemoryUsageTracker();
    const rec = vi.spyOn(usage, 'record');
    const a = new PageSpeedAuditor({ apiKey: 'KEY123', usage });
    const s = await a.audit('https://sharmadental.example/', { campaignId: 'c1' });
    expect(s).toEqual({ performance: 46, seo: 90, accessibility: 100, bestPractices: 83 });
    const u = seen as unknown as URL;
    expect(u.searchParams.get('url')).toBe('https://sharmadental.example/');
    expect(u.searchParams.get('strategy')).toBe('mobile');
    expect(u.searchParams.getAll('category')).toEqual([
      'performance',
      'seo',
      'accessibility',
      'best-practices',
    ]);
    expect(u.searchParams.get('key')).toBe('KEY123');
    expect(rec).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'pagespeed',
        endpoint: 'run',
        units: 1,
        campaignId: 'c1',
      }),
    );
  });

  it('missing categories become null', async () => {
    server.use(http.get(RUN, () => HttpResponse.json({ lighthouseResult: { categories: {} } })));
    const a = new PageSpeedAuditor({ apiKey: 'K', usage: new MemoryUsageTracker() });
    expect(await a.audit('https://x.example/')).toEqual({
      performance: null,
      seo: null,
      accessibility: null,
      bestPractices: null,
    });
  });

  it('redacts the key from errors', async () => {
    server.use(http.get(RUN, () => new HttpResponse('boom', { status: 500 })));
    const a = new PageSpeedAuditor({ apiKey: 'SECRETKEY', usage: new MemoryUsageTracker() });
    const err = await a.audit('https://x.example/').catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).message)).not.toContain('SECRETKEY');
  });

  it('redacts the key from network errors', async () => {
    const fetchImpl = (async (u: string) => {
      throw new Error(`failed ${u}`);
    }) as unknown as typeof fetch;
    const a = new PageSpeedAuditor({
      apiKey: 'SECRETKEY',
      usage: new MemoryUsageTracker(),
      fetchImpl,
    });
    const err = (await a.audit('https://x.example/').catch((e: Error) => e)) as Error;
    expect(err.message).toContain('failed');
    expect(err.message).not.toContain('SECRETKEY');
  });

  it('returns null when the page cannot be analysed (400)', async () => {
    server.use(
      http.get(RUN, () =>
        HttpResponse.json({ error: { message: 'FAILED_DOCUMENT_REQUEST' } }, { status: 400 }),
      ),
    );
    const a = new PageSpeedAuditor({ apiKey: 'K', usage: new MemoryUsageTracker() });
    expect(await a.audit('https://x.example/')).toBeNull();
  });
});

describe('LocalLighthouseAuditor', () => {
  it('returns the injected run scores', async () => {
    const scores = { performance: 70, seo: 80, accessibility: 90, bestPractices: 60 };
    const run = vi.fn().mockResolvedValue(scores);
    expect(await new LocalLighthouseAuditor({ run }).audit('https://x.example/')).toEqual(scores);
    expect(run).toHaveBeenCalledWith('https://x.example/');
  });
});

describe('FakePerformanceAuditor', () => {
  it('uses scores by host, else deterministic defaults', async () => {
    const s = { performance: 10, seo: 20, accessibility: 30, bestPractices: 40 };
    const f = new FakePerformanceAuditor({ scores: { 'slow.example': s } });
    expect(await f.audit('https://slow.example/x')).toEqual(s);
    const d1 = await f.audit('https://other.example/');
    expect(d1).toEqual(await f.audit('https://other.example/'));
    expect(d1?.performance).toEqual(expect.any(Number));
  });
});
