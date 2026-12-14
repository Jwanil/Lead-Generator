import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import type { CallCtx } from '../places/types';
import { fetchWithRetry } from './http';
import type { GroundingAnswer, GroundingProvider } from './types';

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    groundingMetadata?: {
      groundingChunks?: { web?: { uri?: string; title?: string } }[];
      searchEntryPoint?: { renderedContent?: string };
    };
  }[];
}

/**
 * Gemini grounding with Google Search. Answers must not be stored, and the search entry point
 * HTML must be shown wherever the answer is shown (grounding display rules).
 */
export class GeminiGroundingProvider implements GroundingProvider {
  constructor(
    private readonly o: {
      apiKey: string;
      model: string;
      usage: UsageRecorder & BudgetGuard;
      fetchImpl?: typeof fetch;
    },
  ) {}
  async ask(question: string, ctx?: CallCtx): Promise<GroundingAnswer> {
    await this.o.usage.assertWithinBudget('gemini', 'grounded', 1);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.o.model)}:generateContent`;
    const res = await fetchWithRetry(this.o.fetchImpl ?? fetch, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.o.apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: question }] }],
        tools: [{ google_search: {} }],
      }),
    });
    if (!res.ok) throw new Error(`Gemini grounding failed: HTTP ${res.status}`);
    const json = (await res.json()) as GeminiResponse;
    const cand = json.candidates?.[0];
    await this.o.usage.record({
      provider: 'gemini',
      endpoint: 'grounded',
      units: 1,
      costUsd: 0,
      campaignId: ctx?.campaignId ?? null,
    });
    const meta = cand?.groundingMetadata;
    return {
      answer: (cand?.content?.parts ?? []).map((p) => p.text ?? '').join(''),
      sources: (meta?.groundingChunks ?? []).flatMap((c) =>
        c.web?.uri ? [{ url: c.web.uri, title: c.web.title ?? '' }] : [],
      ),
      searchEntryPointHtml: meta?.searchEntryPoint?.renderedContent ?? null,
    };
  }
}
