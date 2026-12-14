import { describe, expect, it } from 'vitest';
import { GRADE_COLOURS, GradeBadge } from './grade-badge';
import { ScoreReasons } from './score-reasons';

describe('GradeBadge', () => {
  it.each([
    ['A', 'bg-green-600'],
    ['B', 'bg-lime-500'],
    ['C', 'bg-yellow-400'],
    ['D', 'bg-orange-500'],
    ['F', 'bg-red-600'],
  ] as const)('colours %s with %s', (grade, cls) => {
    expect(GRADE_COLOURS[grade]).toContain(cls);
    const el = GradeBadge({ grade, label: `Grade ${grade}` });
    expect(el.props.className).toContain(cls);
    expect(el.props['aria-label']).toBe(`Grade ${grade}`);
  });
});

describe('ScoreReasons', () => {
  it('shows the top 3 reasons by absolute points by default', () => {
    const reasons = [
      { code: 'a', text: 'A', points: 5 },
      { code: 'b', text: 'B', points: -20 },
      { code: 'c', text: 'C', points: 10 },
      { code: 'd', text: 'D', points: 1 },
    ];
    const el = ScoreReasons({ reasons });
    const items = el.props.children as { key: string }[];
    expect(items.map((i) => i.key)).toEqual(['b', 'c', 'a']);
    expect((ScoreReasons({ reasons, max: 1 }).props.children as unknown[]).length).toBe(1);
  });
});
