import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BudgetExceededError, MemoryUsageTracker } from '@leadgen/core/usage';
import { server } from '../testing/msw';
import { ClaudeApiProvider } from './claude-api';
import { LlmOutputInvalidError, LlmRateLimitedError, LlmRefusalError } from './types';

interface Body {
  [k: string]: ReturnType<typeof JSON.parse>;
}
const URL = 'https://api.anthropic.com/v1/messages';
const schema = z.strictObject({ answer: z.string() });
const req = { system: 'SYS', prompt: 'hello', promptVersion: 'draft.v1' };

function message(text: string, extra: Body = {}) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 200 },
    ...extra,
  };
}

function capture(response: () => Response) {
  const seen: { body: Body; headers: Headers }[] = [];
  server.use(
    http.post(URL, async ({ request }) => {
      seen.push({ body: (await request.json()) as Body, headers: request.headers });
      return response();
    }),
  );
  return seen;
}
const provider = (usage = new MemoryUsageTracker()) => ({
  usage,
  p: new ClaudeApiProvider({ apiKey: 'sk-ant-fake', usage }),
});

describe('ClaudeApiProvider', () => {
  it('Sonnet: beta parse with fallbacks, cached system, structured output, medium effort', async () => {
    const seen = capture(() => HttpResponse.json(message('{"answer":"hi"}')));
    const { p, usage } = provider();
    const res = await p.run('draft', req, schema);
    expect(res.output).toEqual({ answer: 'hi' });
    expect(res.provider).toBe('claude-api');
    expect(res.usage).toEqual({ inputTokens: 1000, outputTokens: 200 });
    const b = seen[0]!.body;
    expect(b.model).toBe('claude-sonnet-5-5');
    expect(b.max_tokens).toBe(4096);
    expect(b.system).toEqual([{ type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } }]);
    expect(b.output_config.effort).toBe('medium');
    expect(b.output_config.format.type).toBe('json_schema');
    expect(b.fallbacks).toBe('default');
    expect(seen[0]!.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    for (const k of ['thinking', 'temperature', 'top_p', 'top_k']) expect(b).not.toHaveProperty(k);
    expect(b.messages).toEqual([{ role: 'user', content: 'hello' }]);
    const rec = usage.calls('claude_api', 'draft');
    expect(rec).toHaveLength(1);
    expect(rec[0]!.costUsd).toBeCloseTo((1000 * 2 + 200 * 10) / 1e6);
  });

  it('Haiku: plain parse, no fallbacks, low effort', async () => {
    const seen = capture(() =>
      HttpResponse.json(message('{"answer":"hi"}', { model: 'claude-haiku-5-5' })),
    );
    const res = await provider().p.run('classify_reply', req, schema);
    expect(res.model).toBe('claude-haiku-5-5');
    const b = seen[0]!.body;
    expect(b.model).toBe('claude-haiku-5-5');
    expect(b.output_config.effort).toBe('low');
    expect(b).not.toHaveProperty('fallbacks');
    expect(seen[0]!.headers.get('anthropic-beta') ?? '').not.toContain('server-side-fallback');
  });

  it('refusal -> LlmRefusalError', async () => {
    capture(() => HttpResponse.json(message('', { stop_reason: 'refusal', content: [] })));
    await expect(provider().p.run('draft', req, schema)).rejects.toBeInstanceOf(LlmRefusalError);
  });

  it.each([429, 529])('HTTP %i -> LlmRateLimitedError using retry-after', async (status) => {
    capture(() =>
      HttpResponse.json(
        { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } },
        { status, headers: { 'retry-after': '7', 'x-should-retry': 'false' } },
      ),
    );
    const err = (await provider()
      .p.run('draft', req, schema)
      .catch((e: unknown) => e)) as LlmRateLimitedError;
    expect(err).toBeInstanceOf(LlmRateLimitedError);
    expect(err.retryAfterMs).toBe(7000);
  });

  it('checks the budget before calling and does not call when exceeded', async () => {
    const seen = capture(() => HttpResponse.json(message('{"answer":"hi"}')));
    const usage = new MemoryUsageTracker({
      claude_api: { dailyUnits: null, monthlyUnits: null, monthlyUsd: 1 },
    });
    await usage.record({ provider: 'claude_api', endpoint: 'draft', units: 1, costUsd: 1.5 });
    await expect(provider(usage).p.run('draft', req, schema)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(seen).toHaveLength(0);
  });

  it('invalid JSON output -> LlmOutputInvalidError', async () => {
    capture(() => HttpResponse.json(message('{"wrong":1}')));
    await expect(provider().p.run('draft', req, schema)).rejects.toBeInstanceOf(
      LlmOutputInvalidError,
    );
  });
});
