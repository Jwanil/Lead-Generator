import { describe, expect, it } from 'vitest';
import { QUEUE_NAMES } from '@leadgen/integrations';
import { buildRegistry } from './registry';

const base = { llmBatchSize: 20, llmBatchIntervalMs: 900_000 };

describe('buildRegistry', () => {
  it('has one entry per queue with the planned concurrency', () => {
    const r = buildRegistry({ ...base, llmProvider: 'fake' });
    expect(r.map((e) => e.queue)).toEqual([...QUEUE_NAMES]);
    expect(Object.fromEntries(r.map((e) => [e.queue, e.concurrency]))).toEqual({
      discover: 1,
      dedupe: 4,
      enrich: 4,
      audit: 2,
      'analyze-needs': 2,
      score: 4,
      draft: 2,
      send: 1,
      'ingest-reply': 1,
      'classify-reply': 2,
      'follow-up': 1,
      calendar: 1,
      notify: 2,
      maintenance: 1,
      learning: 1,
      system: 1,
    });
    expect(r.filter((e) => e.llm).map((e) => e.queue)).toEqual([
      'analyze-needs',
      'draft',
      'classify-reply',
    ]);
    expect(r.find((e) => e.queue === 'send')?.limiter).toEqual({ max: 1, duration: 60_000 });
  });

  it('limits LLM queues per provider: none for fake, batches for claude-code, 50/min for the API', () => {
    const limiters = (llmProvider: 'fake' | 'claude-code' | 'claude-api') =>
      buildRegistry({ ...base, llmProvider })
        .filter((e) => e.llm)
        .map((e) => e.limiter);
    expect(limiters('fake')).toEqual([undefined, undefined, undefined]);
    expect(limiters('claude-code')).toEqual(Array(3).fill({ max: 20, duration: 900_000 }));
    expect(limiters('claude-api')).toEqual(Array(3).fill({ max: 50, duration: 60_000 }));
    // Non-LLM queues keep their own limiter (or none).
    const r = buildRegistry({ ...base, llmProvider: 'claude-api' });
    expect(r.find((e) => e.queue === 'score')?.limiter).toBeUndefined();
  });
});
