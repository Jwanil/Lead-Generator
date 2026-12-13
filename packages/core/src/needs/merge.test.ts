import { describe, expect, it } from 'vitest';
import { mergeNeeds, type NeedSignal } from './index';

// mergeNeeds ships in Task 2 because Task 5 uses it while Task 4 builds the rest of needs.
describe('mergeNeeds', () => {
  it('keeps one signal per service with the max confidence, sorted descending', () => {
    const s = (service: NeedSignal['service'], confidence: number): NeedSignal => ({
      service,
      confidence,
      evidence: `${service} ${confidence}`,
      source: 'rule',
    });
    expect(
      mergeNeeds([
        s('automation', 0.5),
        s('website', 0.95),
        s('automation', 0.6),
        s('booking', 0.7),
      ]),
    ).toEqual([s('website', 0.95), s('booking', 0.7), s('automation', 0.6)]);
    expect(mergeNeeds([])).toEqual([]);
  });
});
