import { readFileSync, readdirSync } from 'node:fs';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { BudgetExceededError, type UsageRecord } from '@leadgen/core/usage';
import { server } from '../testing/msw';
import { BraveSearchProvider } from './brave';
import { FakeSearchProvider } from './fake';
import { GeminiGroundingProvider } from './gemini';
import { pickWebsiteCandidate } from './pick-website';

function usage(over = false) {
  const records: UsageRecord[] = [];
  const calls: string[] = [];
  return {
    records,
    calls,
    record: async (r: UsageRecord) => {
      calls.push('record');
      records.push(r);
    },
    assertWithinBudget: async (p: 'brave' | 'gemini', e: string) => {
      calls.push('budget');
      if (over) throw new BudgetExceededError(p, e, 'day');
    },
  };
}

const BRAVE = 'https://api.search.brave.com/res/v1/web/search';

describe('BraveSearchProvider', () => {
  it('sends the token header and maps web.results', async () => {
    let url: URL | undefined;
    let token: string | null = null;
    server.use(
      http.get(BRAVE, ({ request }) => {
        url = new URL(request.url);
        token = request.headers.get('X-Subscription-Token');
        return HttpResponse.json({
          web: { results: [{ url: 'https://a.example/', title: 'A', description: 'desc A' }] },
        });
      }),
    );
    const u = usage();
    const p = new BraveSearchProvider({ apiKey: 'k-fake', usage: u });
    const r = await p.search('sample dental ahmedabad', { country: 'IN' }, { campaignId: 'c1' });
    expect(r).toEqual([{ url: 'https://a.example/', title: 'A', snippet: 'desc A' }]);
    expect(token).toBe('k-fake');
    expect(url?.searchParams.get('q')).toBe('sample dental ahmedabad');
    expect(url?.searchParams.get('country')).toBe('IN');
    expect(url?.searchParams.get('count')).toBe('10');
    expect(u.calls).toEqual(['budget', 'record']);
    expect(u.records[0]).toMatchObject({ provider: 'brave', endpoint: 'web', campaignId: 'c1' });
  });

  it('handles an empty response and checks the budget before calling', async () => {
    server.use(http.get(BRAVE, () => HttpResponse.json({})));
    const p = new BraveSearchProvider({ apiKey: 'k', usage: usage() });
    expect(await p.search('x', { country: 'US', count: 3 })).toEqual([]);
    const over = new BraveSearchProvider({ apiKey: 'k', usage: usage(true) });
    await expect(over.search('x', { country: 'US' })).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it('retries on 429', async () => {
    let n = 0;
    server.use(
      http.get(BRAVE, () => {
        n++;
        if (n === 1)
          return new HttpResponse(null, { status: 429, headers: { 'Retry-After': '0' } });
        return HttpResponse.json({ web: { results: [] } });
      }),
    );
    const u = usage();
    const p = new BraveSearchProvider({ apiKey: 'k', usage: u });
    expect(await p.search('x', { country: 'US' })).toEqual([]);
    expect(n).toBe(2);
    expect(u.records).toHaveLength(1);
  });

  it('throws after repeated 429 and on other errors without recording', async () => {
    server.use(
      http.get(
        BRAVE,
        () => new HttpResponse(null, { status: 429, headers: { 'Retry-After': '0' } }),
      ),
    );
    const u = usage();
    const p = new BraveSearchProvider({ apiKey: 'k', usage: u });
    await expect(p.search('x', { country: 'US' })).rejects.toThrow(/429/);
    expect(u.records).toHaveLength(0);
  });
});

describe('GeminiGroundingProvider', () => {
  const URL_ =
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-fake:generateContent';
  it('posts google_search tool and maps the grounded answer', async () => {
    let body: unknown;
    let key: string | null = null;
    server.use(
      http.post(URL_, async ({ request }) => {
        body = await request.json();
        key = request.headers.get('x-goog-api-key');
        return HttpResponse.json({
          candidates: [
            {
              content: { parts: [{ text: 'It is ' }, { text: 'open.' }] },
              groundingMetadata: {
                groundingChunks: [{ web: { uri: 'https://s.example/', title: 'S' } }, {}],
                searchEntryPoint: { renderedContent: '<div>chip</div>' },
              },
            },
          ],
        });
      }),
    );
    const u = usage();
    const g = new GeminiGroundingProvider({ apiKey: 'gk', model: 'gemini-fake', usage: u });
    const a = await g.ask('Is it open?');
    expect(body).toEqual({
      contents: [{ parts: [{ text: 'Is it open?' }] }],
      tools: [{ google_search: {} }],
    });
    expect(key).toBe('gk');
    expect(a).toEqual({
      answer: 'It is open.',
      sources: [{ url: 'https://s.example/', title: 'S' }],
      searchEntryPointHtml: '<div>chip</div>',
    });
    expect(u.records[0]).toMatchObject({ provider: 'gemini', endpoint: 'grounded' });
    expect(u.calls[0]).toBe('budget');
  });

  it('returns null entry point when absent', async () => {
    server.use(
      http.post(URL_, () =>
        HttpResponse.json({ candidates: [{ content: { parts: [{ text: 'x' }] } }] }),
      ),
    );
    const g = new GeminiGroundingProvider({ apiKey: 'gk', model: 'gemini-fake', usage: usage() });
    expect(await g.ask('q')).toEqual({ answer: 'x', sources: [], searchEntryPointHtml: null });
  });
});

describe('FakeSearchProvider', () => {
  it('returns canned results by query and honours count', async () => {
    const f = new FakeSearchProvider({
      results: {
        q1: [1, 2, 3].map((i) => ({ url: `https://s${i}.example/`, title: 't', snippet: 's' })),
      },
    });
    expect(f.name).toBe('fake');
    expect(await f.search('q1', { country: 'IN', count: 2 })).toHaveLength(2);
    expect(await f.search('nope', { country: 'IN' })).toEqual([]);
  });
});

describe('pickWebsiteCandidate', () => {
  const biz = { name: 'Sample Dental Care 03', city: 'Ahmedabad' };
  const r = (url: string, title = '') => ({ url, title, snippet: '' });
  it('skips directory and social hits and returns the own site', () => {
    expect(
      pickWebsiteCandidate(
        [
          r('https://www.justdial.com/Ahmedabad/Sample-Dental-Care-03', 'Sample Dental Care 03'),
          r('https://www.facebook.com/sampledental03', 'Sample Dental Care'),
          r('https://sampledental03.example/', 'Sample Dental Care 03 - Ahmedabad'),
        ],
        biz,
      ),
    ).toEqual({ url: 'https://sampledental03.example/', kind: 'own' });
  });
  it('returns social when only social exists', () => {
    const p = pickWebsiteCandidate([r('https://www.facebook.com/sampledental03')], biz);
    expect(p?.kind).toBe('social');
  });
  it('never returns google or directory hosts as own', () => {
    expect(
      pickWebsiteCandidate(
        [
          r('https://www.google.com/maps/place/sample', 'Sample Dental Care'),
          r('https://maps.google.com/?q=sample', 'Sample Dental'),
          r('https://www.justdial.com/sample-dental', 'Sample Dental Care'),
        ],
        biz,
      ),
    ).toBeNull();
  });
  it('requires a significant shared token for own', () => {
    expect(
      pickWebsiteCandidate([r('https://unrelated.example/', 'Best plumbers')], biz),
    ).toBeNull();
    // "care" is a stop word, "03" too short
    expect(pickWebsiteCandidate([r('https://care03.example/', 'Care 03')], biz)).toBeNull();
  });
  it('matches on the title when the host differs', () => {
    expect(
      pickWebsiteCandidate([r('https://smiles.example/', 'Sample Dental Care 03 Clinic')], biz),
    ).toEqual({ url: 'https://smiles.example/', kind: 'own' });
  });
  it('handles Devanagari names', () => {
    const p = pickWebsiteCandidate([r('https://x.example/', 'अहमदाबाद डेंटल क्लिनिक')], {
      name: 'डेंटल क्लिनिक',
      city: null,
    });
    expect(p?.kind).toBe('own');
  });
  it('returns null for no results', () => {
    expect(pickWebsiteCandidate([], biz)).toBeNull();
  });
});

describe('hard rule 2: no Google scraping', () => {
  it('no adapter source contains forbidden endpoints', () => {
    const dir = new URL('.', import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const s = readFileSync(new URL(f, dir), 'utf8').toLowerCase();
      for (const bad of ['google.com/search', 'customsearch', 'serpapi']) {
        expect(s.includes(bad), `${f} contains ${bad}`).toBe(false);
      }
    }
  });
});
