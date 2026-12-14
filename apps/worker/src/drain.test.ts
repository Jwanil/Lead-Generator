import { describe, expect, it } from 'vitest';
import { waitForIdle, type QueueTotals } from './drain';

const t = (waiting: number, active = 0, prioritized = 0, delayed = 0): QueueTotals => ({
  waiting,
  active,
  prioritized,
  delayed,
  failed: 0,
});

function clock() {
  let now = 0;
  return { now: () => now, sleep: async (ms: number) => void (now += ms) };
}

describe('waitForIdle', () => {
  it('returns ok after two idle polls in a row, ignoring delayed jobs', async () => {
    const seq = [t(3), t(0, 1), t(0), t(0, 0, 1), t(0, 0, 0, 5), t(0, 0, 0, 5)];
    let i = 0;
    const r = await waitForIdle(async () => seq[Math.min(i++, seq.length - 1)]!, {
      timeoutMs: 60_000,
      ...clock(),
    });
    expect(r).toMatchObject({ ok: true, polls: 6 });
    expect(r.last.delayed).toBe(5);
  });

  it('times out when work never stops', async () => {
    const r = await waitForIdle(async () => t(1), { timeoutMs: 1_000, pollMs: 250, ...clock() });
    expect(r.ok).toBe(false);
    expect(r.polls).toBe(5);
  });
});
