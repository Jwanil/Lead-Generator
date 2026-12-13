import { describe, expect, it } from 'vitest';
import {
  addBusinessDays,
  checkSendable,
  isWithinSendWindow,
  localParts,
  nextSendWindowStart,
  parseWindow,
  zonedTimeToUtc,
  type SendContext,
} from './index';
import { baseContext, holidaysFor } from './test-fixtures';

const US_DAYS = [1, 2, 3, 4, 5];
const IN_DAYS = [1, 2, 3, 4, 5, 6];
const CHI = 'America/Chicago';
const IST = 'Asia/Kolkata';
const NONE: ReadonlySet<string> = new Set();

function at(ctx: SendContext, iso: string): SendContext {
  ctx.now = new Date(iso);
  return ctx;
}

describe('localParts', () => {
  it('gives the local date, ISO weekday and minutes', () => {
    expect(localParts(new Date('2026-12-14T14:59:00Z'), CHI)).toEqual({
      isoDate: '2026-12-14',
      isoWeekday: 1,
      minutes: 8 * 60 + 59,
    });
    expect(localParts(new Date('2026-12-13T18:30:00Z'), IST)).toEqual({
      isoDate: '2026-12-14',
      isoWeekday: 1,
      minutes: 0,
    });
    expect(localParts(new Date('2026-12-13T18:29:00Z'), IST)).toEqual({
      isoDate: '2026-12-13',
      isoWeekday: 7,
      minutes: 23 * 60 + 59,
    });
  });

  it('local midnight is minute 0, never 24:00', () => {
    expect(localParts(new Date('2026-12-14T06:00:00Z'), CHI).minutes).toBe(0);
  });

  it('throws on an unknown time zone', () => {
    expect(() => localParts(new Date(), 'Mars/Olympus_Mons')).toThrow(RangeError);
  });
});

describe('zonedTimeToUtc and DST (Review Focus 3)', () => {
  it('09:00 Chicago before DST starts on 2026-03-08 is 15:00Z (CST)', () => {
    expect(zonedTimeToUtc('2026-03-06', 540, CHI).toISOString()).toBe('2026-03-06T15:00:00.000Z');
  });

  it('09:00 Chicago after DST starts is 14:00Z (CDT)', () => {
    expect(zonedTimeToUtc('2026-03-09', 540, CHI).toISOString()).toBe('2026-03-09T14:00:00.000Z');
  });

  it('on the DST day itself, 09:00 is already CDT', () => {
    expect(zonedTimeToUtc('2026-03-08', 540, CHI).toISOString()).toBe('2026-03-08T14:00:00.000Z');
  });

  it('after DST ends on 2026-11-01, 09:00 is CST again', () => {
    expect(zonedTimeToUtc('2026-10-30', 540, CHI).toISOString()).toBe('2026-10-30T14:00:00.000Z');
    expect(zonedTimeToUtc('2026-11-02', 540, CHI).toISOString()).toBe('2026-11-02T15:00:00.000Z');
  });

  it('IST has no DST', () => {
    expect(zonedTimeToUtc('2026-03-09', 600, IST).toISOString()).toBe('2026-03-09T04:30:00.000Z');
    expect(zonedTimeToUtc('2026-07-09', 600, IST).toISOString()).toBe('2026-07-09T04:30:00.000Z');
  });

  it('minute 1440 is the next local midnight', () => {
    expect(zonedTimeToUtc('2026-12-14', 1440, CHI).toISOString()).toBe('2026-12-15T06:00:00.000Z');
  });

  it('round-trips with localParts', () => {
    for (const d of ['2026-03-07', '2026-03-08', '2026-03-09', '2026-10-31', '2026-11-01']) {
      for (const min of [0, 540, 1020, 1439]) {
        const u = zonedTimeToUtc(d, min, CHI);
        const lp = localParts(u, CHI);
        if (d === '2026-03-08' && min >= 120 && min < 180) continue; // the skipped hour
        expect({ d: lp.isoDate, m: lp.minutes }).toEqual({ d, m: min });
      }
    }
  });

  it('rejects a malformed date or zone', () => {
    expect(() => zonedTimeToUtc('2026-3-9', 540, CHI)).toThrow(RangeError);
    expect(() => zonedTimeToUtc('2026-03-09', 540, 'Nowhere/Land')).toThrow(RangeError);
  });

  it('isWithinSendWindow across the DST change', () => {
    // 09:30 CDT Monday
    expect(
      isWithinSendWindow(new Date('2026-03-09T14:30:00Z'), CHI, US_DAYS, '09:00-17:00', NONE),
    ).toBe(true);
    // 17:00 CDT Monday: end is exclusive
    expect(
      isWithinSendWindow(new Date('2026-03-09T22:00:00Z'), CHI, US_DAYS, '09:00-17:00', NONE),
    ).toBe(false);
    // 08:30 CDT Monday: in CST this would have been 09:30, so a server-time or fixed-offset bug shows here
    expect(
      isWithinSendWindow(new Date('2026-03-09T13:30:00Z'), CHI, US_DAYS, '09:00-17:00', NONE),
    ).toBe(false);
    // 16:30 CST Friday before DST
    expect(
      isWithinSendWindow(new Date('2026-03-06T22:30:00Z'), CHI, US_DAYS, '09:00-17:00', NONE),
    ).toBe(true);
  });

  it('nextSendWindowStart from a Saturday before DST lands on Monday 09:00 CDT', () => {
    const next = nextSendWindowStart(
      new Date('2026-03-07T18:00:00Z'),
      CHI,
      US_DAYS,
      '09:00-17:00',
      NONE,
    );
    expect(next?.toISOString()).toBe('2026-03-09T14:00:00.000Z');
  });

  it('nextSendWindowStart after Friday close before DST ends lands on Monday 09:00 CST', () => {
    const next = nextSendWindowStart(
      new Date('2026-10-30T22:00:00Z'),
      CHI,
      US_DAYS,
      '09:00-17:00',
      NONE,
    );
    expect(next?.toISOString()).toBe('2026-11-02T15:00:00.000Z');
  });

  it('gate: Monday 2026-03-09 08:30 CDT is outside, retryAt 09:00 CDT', () => {
    const r = checkSendable(at(baseContext('US'), '2026-03-09T13:30:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['outside_window'],
      retryAt: new Date('2026-03-09T14:00:00Z'),
    });
  });

  it('gate: Friday 2026-03-06 08:30 CST is outside, retryAt 09:00 CST', () => {
    const r = checkSendable(at(baseContext('US'), '2026-03-06T14:30:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['outside_window'],
      retryAt: new Date('2026-03-06T15:00:00Z'),
    });
  });
});

describe('parseWindow', () => {
  it('parses HH:MM-HH:MM', () => {
    expect(parseWindow('10:00-18:00')).toEqual({ startMin: 600, endMin: 1080 });
    expect(parseWindow('09:30-17:15')).toEqual({ startMin: 570, endMin: 1035 });
    expect(parseWindow('00:00-24:00')).toEqual({ startMin: 0, endMin: 1440 });
  });

  it.each([
    '',
    '10-18',
    '10:00',
    '18:00-10:00',
    '10:00-10:00',
    '25:00-26:00',
    '10:60-11:00',
    '24:30-24:45',
    '00:00-24:01',
  ])('rejects %j', (w) => {
    expect(() => parseWindow(w)).toThrow(RangeError);
  });
});

describe('isWithinSendWindow and the gate window (US, America/Chicago, Mon-Fri 09:00-17:00)', () => {
  it('Monday 2026-12-14 08:59 CST -> outside_window, retryAt 09:00 CST that day', () => {
    const r = checkSendable(at(baseContext('US'), '2026-12-14T14:59:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['outside_window'],
      retryAt: new Date('2026-12-14T15:00:00Z'),
    });
  });

  it('Monday 09:00 CST allowed', () => {
    expect(checkSendable(at(baseContext('US'), '2026-12-14T15:00:00Z'))).toEqual({ ok: true });
  });

  it('Friday 2026-12-18 16:59 CST allowed; 17:00 blocked (end is exclusive)', () => {
    expect(checkSendable(at(baseContext('US'), '2026-12-18T22:59:00Z'))).toEqual({ ok: true });
    const r = checkSendable(at(baseContext('US'), '2026-12-18T23:00:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['outside_window'],
      // Monday 2026-12-21 09:00 CST
      retryAt: new Date('2026-12-21T15:00:00Z'),
    });
  });

  it('Saturday blocked, retryAt Monday 09:00', () => {
    const r = checkSendable(at(baseContext('US'), '2026-12-19T18:00:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['outside_window'],
      retryAt: new Date('2026-12-21T15:00:00Z'),
    });
  });

  it('pure function agrees', () => {
    expect(
      isWithinSendWindow(new Date('2026-12-14T14:59:00Z'), CHI, US_DAYS, '09:00-17:00', NONE),
    ).toBe(false);
    expect(
      isWithinSendWindow(new Date('2026-12-14T15:00:00Z'), CHI, US_DAYS, '09:00-17:00', NONE),
    ).toBe(true);
    expect(
      isWithinSendWindow(new Date('2026-12-19T18:00:00Z'), CHI, US_DAYS, '09:00-17:00', NONE),
    ).toBe(false);
  });

  it('a holiday is outside the window', () => {
    expect(
      isWithinSendWindow(
        new Date('2026-12-14T16:00:00Z'),
        CHI,
        US_DAYS,
        '09:00-17:00',
        new Set(['2026-12-14']),
      ),
    ).toBe(false);
  });

  it('uses the recipient zone, not New York or UTC: 08:30 Chicago is 09:30 New York', () => {
    expect(
      isWithinSendWindow(new Date('2026-12-14T14:30:00Z'), CHI, US_DAYS, '09:00-17:00', NONE),
    ).toBe(false);
    expect(
      isWithinSendWindow(
        new Date('2026-12-14T14:30:00Z'),
        'America/New_York',
        US_DAYS,
        '09:00-17:00',
        NONE,
      ),
    ).toBe(true);
    expect(
      isWithinSendWindow(
        new Date('2026-12-14T17:30:00Z'),
        'America/Los_Angeles',
        US_DAYS,
        '09:00-17:00',
        NONE,
      ),
    ).toBe(true);
    expect(
      isWithinSendWindow(
        new Date('2026-12-14T16:30:00Z'),
        'America/Los_Angeles',
        US_DAYS,
        '09:00-17:00',
        NONE,
      ),
    ).toBe(false);
  });
});

describe('isWithinSendWindow and the gate window (IN, Asia/Kolkata, Mon-Sat 10:00-18:00)', () => {
  it('Saturday 2026-12-12 10:00 IST allowed', () => {
    expect(checkSendable(at(baseContext('IN'), '2026-12-12T04:30:00Z'))).toEqual({ ok: true });
    expect(
      isWithinSendWindow(new Date('2026-12-12T04:30:00Z'), IST, IN_DAYS, '10:00-18:00', NONE),
    ).toBe(true);
  });

  it('Saturday 09:59 IST blocked', () => {
    expect(
      isWithinSendWindow(new Date('2026-12-12T04:29:00Z'), IST, IN_DAYS, '10:00-18:00', NONE),
    ).toBe(false);
  });

  it('Sunday 2026-12-13 blocked, retryAt Monday 10:00 IST', () => {
    const r = checkSendable(at(baseContext('IN'), '2026-12-13T06:30:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['outside_window'],
      retryAt: new Date('2026-12-14T04:30:00Z'),
    });
  });

  it('Monday 18:00 IST blocked, retryAt Tuesday 10:00 IST', () => {
    const r = checkSendable(at(baseContext('IN'), '2026-12-14T12:30:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['outside_window'],
      retryAt: new Date('2026-12-15T04:30:00Z'),
    });
  });
});

describe('unknown time zone (Review Focus 3): never sent in server time', () => {
  it.each(['IN', 'US'] as const)('%s timezone null -> unknown_timezone, no retryAt', (m) => {
    const ctx = baseContext(m);
    ctx.company.timezone = null;
    expect(checkSendable(ctx)).toEqual({ ok: false, reasons: ['unknown_timezone'], retryAt: null });
  });

  it.each(['', '   ', 'Mars/Phobos', 'CST6CDT-not-a-zone', 'Asia/Calcutta '])(
    'unrecognised zone %j -> unknown_timezone',
    (tz) => {
      const ctx = baseContext('US');
      ctx.company.timezone = tz;
      expect(checkSendable(ctx)).toEqual({
        ok: false,
        reasons: ['unknown_timezone'],
        retryAt: null,
      });
    },
  );

  it('unknown zone also blocks at the draft stage', () => {
    const ctx = baseContext('IN', { stage: 'draft' });
    ctx.company.timezone = null;
    expect(checkSendable(ctx)).toEqual({ ok: false, reasons: ['unknown_timezone'], retryAt: null });
  });

  it('unknown zone gives no retryAt even when a cap is also hit', () => {
    const ctx = baseContext('US');
    ctx.company.timezone = null;
    ctx.counts.domainSentLast24h = 1;
    const r = checkSendable(ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reasons).toContain('unknown_timezone');
      expect(r.retryAt).toBeNull();
    }
  });
});

describe('nextSendWindowStart', () => {
  it('returns `at` when already inside the window', () => {
    const t = new Date('2026-12-14T16:00:00Z');
    expect(nextSendWindowStart(t, CHI, US_DAYS, '09:00-17:00', NONE)).toEqual(t);
  });

  it('returns that day start when before the start', () => {
    expect(
      nextSendWindowStart(
        new Date('2026-12-14T12:00:00Z'),
        CHI,
        US_DAYS,
        '09:00-17:00',
        NONE,
      )?.toISOString(),
    ).toBe('2026-12-14T15:00:00.000Z');
  });

  it('skips holidays', () => {
    const hol = holidaysFor('US');
    // Thursday 2026-12-24 after close -> Friday 25 is Christmas -> Monday 28
    expect(
      nextSendWindowStart(
        new Date('2026-12-24T23:30:00Z'),
        CHI,
        US_DAYS,
        '09:00-17:00',
        hol,
      )?.toISOString(),
    ).toBe('2026-12-28T15:00:00.000Z');
  });

  it('returns null when nothing opens in 21 days', () => {
    const all = new Set<string>();
    for (let i = 0; i < 40; i++)
      all.add(new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10));
    expect(
      nextSendWindowStart(new Date('2026-12-14T16:00:00Z'), CHI, US_DAYS, '09:00-17:00', all),
    ).toBeNull();
    expect(
      nextSendWindowStart(new Date('2026-12-14T16:00:00Z'), CHI, [], '09:00-17:00', NONE),
    ).toBeNull();
  });
});

describe('addBusinessDays', () => {
  const hol = holidaysFor('US');

  it('US: 4 business days from Thursday 2026-12-17 is Wednesday 2026-12-23', () => {
    const r = addBusinessDays(new Date('2026-12-17T16:00:00Z'), 4, CHI, US_DAYS, hol);
    expect(localParts(r, CHI).isoDate).toBe('2026-12-23');
    expect(r.toISOString()).toBe('2026-12-23T16:00:00.000Z');
  });

  it('US: 10 business days from 2026-12-17 is 2027-01-04 (skips Dec 25 and Jan 1)', () => {
    const r = addBusinessDays(new Date('2026-12-17T16:00:00Z'), 10, CHI, US_DAYS, hol);
    expect(localParts(r, CHI).isoDate).toBe('2027-01-04');
  });

  it('IN: Saturdays count, Republic Day does not', () => {
    const inHol = holidaysFor('IN');
    // Friday 2027-01-22 11:00 IST + 3 -> Sat 23, Mon 25, (Tue 26 holiday), Wed 27
    const r = addBusinessDays(new Date('2027-01-22T05:30:00Z'), 3, IST, IN_DAYS, inHol);
    expect(localParts(r, IST)).toEqual({ isoDate: '2027-01-27', isoWeekday: 3, minutes: 660 });
  });

  it('0 days returns the same instant; negative or empty send days throw', () => {
    const t = new Date('2026-12-17T16:00:00Z');
    expect(addBusinessDays(t, 0, CHI, US_DAYS, hol)).toEqual(t);
    expect(() => addBusinessDays(t, -1, CHI, US_DAYS, hol)).toThrow(RangeError);
    expect(() => addBusinessDays(t, 1, CHI, [], hol)).toThrow(RangeError);
  });

  it('keeps the local time across DST', () => {
    // Friday 2026-03-06 10:00 CST + 1 -> Monday 2026-03-09 10:00 CDT
    const r = addBusinessDays(new Date('2026-03-06T16:00:00Z'), 1, CHI, US_DAYS, NONE);
    expect(r.toISOString()).toBe('2026-03-09T15:00:00.000Z');
  });
});
