import { describe, expect, it } from 'vitest';
import { assignArm, fnv1a32 } from './index';

describe('fnv1a32', () => {
  it('matches the reference FNV-1a values', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });
});

describe('assignArm', () => {
  const arms = ['draft.v1', 'draft.v2'] as const;

  it('is stable for the same experiment and lead', () => {
    const a = assignArm('draft-2027q1', 'lead-123', arms);
    for (let i = 0; i < 5; i++) expect(assignArm('draft-2027q1', 'lead-123', arms)).toBe(a);
  });

  it('splits 10,000 synthetic ids 50/50 within ±3%', () => {
    let v1 = 0;
    for (let i = 0; i < 10_000; i++) {
      if (
        assignArm(
          'draft-2027q1',
          `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          arms,
        ) === 'draft.v1'
      )
        v1++;
    }
    expect(v1 / 10_000).toBeGreaterThan(0.47);
    expect(v1 / 10_000).toBeLessThan(0.53);
  });

  it('throws on empty arms', () => {
    expect(() => assignArm('k', 'l', [])).toThrow();
  });
});
