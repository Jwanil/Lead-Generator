import { describe, expect, it } from 'vitest';
import { QUEUE_NAMES } from './queues';

describe('QUEUE_NAMES', () => {
  it('matches the AGENTS layout plus system', () => {
    expect([...QUEUE_NAMES]).toEqual([
      'discover',
      'dedupe',
      'enrich',
      'audit',
      'analyze-needs',
      'score',
      'draft',
      'send',
      'ingest-reply',
      'classify-reply',
      'follow-up',
      'system',
    ]);
  });
});
