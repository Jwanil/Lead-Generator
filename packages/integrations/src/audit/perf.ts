import { createHash } from 'node:crypto';
import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import type { CallCtx } from '../places/types';
import type { LighthouseScores, PerformanceAuditor } from './types';

const RUN_URL = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

const pct = (score: unknown): number | null =>
  typeof score === 'number' && Number.isFinite(score) ? Math.round(score * 100) : null;

function redact(text: string, key: string): string {
  if (!key) return text;
  return text.split(key).join('[redacted]').split(encodeURIComponent(key)).join('[redacted]');
}

export class PageSpeedAuditor implements PerformanceAuditor {
  readonly name = 'pagespeed' as const;
  constructor(
    private readonly o: {
      apiKey: string;
      usage: UsageRecorder & BudgetGuard;
      fetchImpl?: typeof fetch;
    },
  ) {}

  async audit(url: string, ctx?: CallCtx): Promise<LighthouseScores | null> {
    const { apiKey, usage } = this.o;
    await usage.assertWithinBudget('pagespeed', 'run', 1);
    const q = new URLSearchParams({ url, strategy: 'mobile' });
    for (const c of ['performance', 'seo', 'accessibility', 'best-practices']) {
      q.append('category', c);
    }
    q.set('key', apiKey);
    const doFetch = this.o.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(`${RUN_URL}?${q.toString()}`);
    } catch (e) {
      // The original error may embed the request URL (and so the key): do not chain it.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(redact(`PageSpeed request failed: ${(e as Error).message}`, apiKey));
    }
    await usage.record({
      provider: 'pagespeed',
      endpoint: 'run',
      units: 1,
      costUsd: 0,
      campaignId: ctx?.campaignId ?? null,
    });
    // The page itself could not be analysed (unreachable, blocked, not HTML): no scores.
    if (res.status === 400 || res.status === 404 || res.status === 422) return null;
    if (!res.ok) throw new Error(redact(`PageSpeed HTTP ${res.status}`, apiKey));
    const json = (await res.json()) as {
      lighthouseResult?: { categories?: Record<string, { score?: number | null } | undefined> };
    };
    const c = json.lighthouseResult?.categories;
    if (!c) return null;
    return {
      performance: pct(c.performance?.score),
      seo: pct(c.seo?.score),
      accessibility: pct(c.accessibility?.score),
      bestPractices: pct(c['best-practices']?.score),
    };
  }
}

export class LocalLighthouseAuditor implements PerformanceAuditor {
  readonly name = 'lighthouse' as const;
  constructor(
    private readonly o: {
      chromePath?: string;
      run?: (url: string) => Promise<LighthouseScores>;
    } = {},
  ) {}

  async audit(url: string): Promise<LighthouseScores | null> {
    return this.o.run ? this.o.run(url) : this.runReal(url);
  }

  private async runReal(url: string): Promise<LighthouseScores | null> {
    const [{ default: lighthouse }, chromeLauncher, { chromium }] = await Promise.all([
      import('lighthouse'),
      import('chrome-launcher'),
      import('playwright'),
    ]);
    const chromePath =
      this.o.chromePath ??
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
      chromium.executablePath();
    const chrome = await chromeLauncher.launch({
      chromePath,
      chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'],
    });
    try {
      const r = await lighthouse(url, {
        port: chrome.port,
        output: 'json',
        logLevel: 'error',
        formFactor: 'mobile',
        onlyCategories: ['performance', 'seo', 'accessibility', 'best-practices'],
      });
      const c = r?.lhr.categories;
      if (!c) return null;
      return {
        performance: pct(c.performance?.score),
        seo: pct(c.seo?.score),
        accessibility: pct(c.accessibility?.score),
        bestPractices: pct(c['best-practices']?.score),
      };
    } finally {
      await chrome.kill();
    }
  }
}

export class FakePerformanceAuditor implements PerformanceAuditor {
  readonly name = 'fake' as const;
  /** scores keyed by host */
  constructor(private readonly o: { scores?: Record<string, LighthouseScores> } = {}) {}
  async audit(url: string): Promise<LighthouseScores | null> {
    const host = new URL(url).hostname;
    const given = this.o.scores?.[host];
    if (given) return given;
    // Deterministic per-host scores in 40..99 so fixtures are stable.
    const h = createHash('sha256').update(host).digest();
    const n = (i: number) => 40 + ((h[i] ?? 0) % 60);
    return { performance: n(0), seo: n(1), accessibility: n(2), bestPractices: n(3) };
  }
}
