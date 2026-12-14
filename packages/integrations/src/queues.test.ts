import { describe, expect, it } from 'vitest';
import { QUEUE_NAMES } from './queues';

describe('QUEUE_NAMES', () => {
  it('matches the AGENTS layout plus calendar, notify, maintenance, learning and system (16)', () => {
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
      'calendar',
      'notify',
      'maintenance',
      'learning',
      'system',
    ]);
    expect(QUEUE_NAMES).toHaveLength(16);
  });
});
