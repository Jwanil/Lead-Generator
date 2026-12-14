import { describe, expect, it } from 'vitest';
import { classifyAttemptSuffix } from './classify-reply';

describe('classifyAttemptSuffix', () => {
  it.each([
    [undefined, ''],
    ['classify.m1', ''],
    ['classify.m1.r1765690200000', '.r1765690200000'],
    ['42', '.j42'],
  ] as const)('%s gives %j', (id, expected) => {
    expect(classifyAttemptSuffix(id, 'm1')).toBe(expected);
  });
});
