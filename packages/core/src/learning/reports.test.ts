import { describe, expect, it } from 'vitest';
import { abSummary, isoWeekStart, rejectionSummary, wilson, type ArmStats } from './reports';

const arm = (a: string, sends: number, replies: number): ArmStats => ({
  arm: a,
  sends,
  replies,
  positiveReplies: 0,
});

describe('wilson', () => {
  it('10 of 100', () => {
    const w = wilson(10, 100);
    expect(w.rate).toBe(0.1);
    expect(w.low).toBeCloseTo(0.0552, 3);
    expect(w.high).toBeCloseTo(0.1744, 3);
  });
  it('zero sends is zero', () => {
    expect(wilson(0, 0)).toEqual({ rate: 0, low: 0, high: 0 });
  });
});

describe('abSummary', () => {
  it('collecting below minSends', () => {
    expect(abSummary([arm('draft.v1', 80, 8), arm('draft.v2', 80, 20)]).status).toBe('collecting');
  });
  it('collecting with a single arm', () => {
    expect(abSummary([arm('draft.v1', 500, 50)]).status).toBe('collecting');
  });
  it('no difference when intervals overlap', () => {
    const r = abSummary([arm('draft.v1', 200, 20), arm('draft.v2', 200, 22)]);
    expect(r.status).toBe('no_difference');
    expect(r.winner).toBeNull();
  });
  it('winner when intervals are apart', () => {
    const r = abSummary([arm('draft.v1', 300, 15), arm('draft.v2', 300, 45)]);
    expect(r.status).toBe('winner');
    expect(r.winner).toBe('draft.v2');
    expect(r.arms[1]!.replyRate).toBeCloseTo(0.15);
  });
});

describe('rejectionSummary', () => {
  it('counts and caps examples', () => {
    const rows = [
      ...Array.from({ length: 5 }, (_, i) => ({
        reason: 'tone' as const,
        kind: 'first_touch' as const,
        promptVersion: 'draft.v1',
        note: `note ${i}`,
      })),
      {
        reason: 'too_long' as const,
        kind: 'follow_up' as const,
        promptVersion: null,
        note: 'x'.repeat(300),
      },
    ];
    const s = rejectionSummary(rows);
    expect(s.total).toBe(6);
    expect(s.byReason.tone).toBe(5);
    expect(s.byReason.too_long).toBe(1);
    expect(s.byReason.other).toBe(0);
    expect(s.byPromptVersion).toEqual({ 'draft.v1': 5, unknown: 1 });
    expect(s.examples.filter((e) => e.reason === 'tone')).toHaveLength(3);
    expect(s.examples.find((e) => e.reason === 'too_long')!.note).toHaveLength(200);
  });
});

describe('isoWeekStart', () => {
  it('Sunday 2026-12-13 in Kolkata maps to Monday 2026-12-07', () => {
    expect(isoWeekStart(new Date('2026-12-13T08:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-07');
  });
  it('uses the local date: Sunday night US is still the previous week', () => {
    expect(isoWeekStart(new Date('2026-12-14T03:00:00Z'), 'America/Chicago')).toBe('2026-12-07');
    expect(isoWeekStart(new Date('2026-12-14T03:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-14');
  });
});
