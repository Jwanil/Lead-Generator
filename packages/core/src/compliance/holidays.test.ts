import { describe, expect, it } from 'vitest';
import { checkSendable, nationalHolidays, type SendContext } from './index';
import { baseContext } from './test-fixtures';

const dates = (country: string, year: number) => nationalHolidays(country, year).map((h) => h.date);

function at(ctx: SendContext, iso: string): SendContext {
  ctx.now = new Date(iso);
  return ctx;
}

describe('nationalHolidays US (federal, observed)', () => {
  it('2026 has the eleven federal holidays on their observed dates', () => {
    expect(nationalHolidays('US', 2026)).toEqual([
      { date: '2026-01-01', name: "New Year's Day" },
      { date: '2026-01-19', name: 'Martin Luther King Jr. Day' },
      { date: '2026-02-16', name: "Presidents' Day" },
      { date: '2026-05-25', name: 'Memorial Day' },
      { date: '2026-06-19', name: 'Juneteenth' },
      { date: '2026-07-03', name: 'Independence Day (observed)' },
      { date: '2026-09-07', name: 'Labor Day' },
      { date: '2026-10-12', name: 'Columbus Day' },
      { date: '2026-11-11', name: 'Veterans Day' },
      { date: '2026-11-26', name: 'Thanksgiving Day' },
      { date: '2026-12-25', name: 'Christmas Day' },
    ]);
  });

  it('Sunday holidays move to Monday', () => {
    // Juneteenth 2027 is a Saturday -> Friday 18; Christmas 2027 Saturday -> Friday 24;
    // Independence Day 2027 is a Sunday -> Monday 5
    const d = dates('US', 2027);
    expect(d).toContain('2027-06-18');
    expect(d).toContain('2027-07-05');
    expect(d).toContain('2027-12-24');
    expect(d).not.toContain('2027-07-04');
  });

  it("a Saturday New Year's Day is observed on Friday Dec 31 of the year before", () => {
    // 2028-01-01 is a Saturday
    expect(dates('US', 2027)).toContain('2027-12-31');
    expect(dates('US', 2028)).not.toContain('2028-01-01');
    expect(dates('US', 2028)).not.toContain('2027-12-31');
  });

  it('every date falls in the requested year and the list is sorted', () => {
    for (const y of [2026, 2027, 2028, 2029, 2030]) {
      const d = dates('US', y);
      expect(d.every((x) => x.startsWith(`${y}-`))).toBe(true);
      expect([...d].sort()).toEqual(d);
    }
  });

  it('Thanksgiving is the fourth Thursday of November', () => {
    expect(dates('US', 2027)).toContain('2027-11-25');
    expect(dates('US', 2028)).toContain('2028-11-23');
  });
});

describe('nationalHolidays IN (fixed national days only)', () => {
  it('has Republic Day, Independence Day and Gandhi Jayanti', () => {
    expect(nationalHolidays('IN', 2027)).toEqual([
      { date: '2027-01-26', name: 'Republic Day' },
      { date: '2027-08-15', name: 'Independence Day' },
      { date: '2027-10-02', name: 'Gandhi Jayanti' },
    ]);
  });

  it('never ships guessed lunar festival dates', () => {
    expect(nationalHolidays('IN', 2026)).toHaveLength(3);
  });

  it('accepts a lower-case country and returns [] for unknown countries', () => {
    expect(dates('in', 2026)).toEqual(['2026-01-26', '2026-08-15', '2026-10-02']);
    expect(nationalHolidays('GB', 2026)).toEqual([]);
  });
});

describe('gate holidays', () => {
  it('IN 2027-01-26 (Tuesday, Republic Day) -> holiday, retryAt Wednesday 10:00 IST', () => {
    const r = checkSendable(at(baseContext('IN'), '2027-01-26T06:30:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['holiday'],
      retryAt: new Date('2027-01-27T04:30:00Z'),
    });
  });

  it('US 2026-07-03 (observed Independence Day) -> holiday, retryAt Monday 2026-07-06 09:00 CDT', () => {
    const r = checkSendable(at(baseContext('US'), '2026-07-03T17:00:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['holiday'],
      retryAt: new Date('2026-07-06T14:00:00Z'),
    });
  });

  it('US 2026-11-26 (Thanksgiving) -> holiday, retryAt Friday 09:00 CST', () => {
    const r = checkSendable(at(baseContext('US'), '2026-11-26T18:00:00Z'));
    expect(r).toEqual({
      ok: false,
      reasons: ['holiday'],
      retryAt: new Date('2026-11-27T15:00:00Z'),
    });
  });

  it('the holiday is judged in the recipient zone: 2027-01-26 00:30 IST is still Jan 25 in UTC', () => {
    const ctx = baseContext('IN', { now: new Date('2027-01-25T19:00:00Z') });
    const r = checkSendable(ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons).toEqual(['holiday']);
  });

  it('admin-entered festival holidays in the set are honoured', () => {
    const ctx = baseContext('IN', { now: new Date('2026-12-14T05:30:00Z') });
    ctx.holidays = new Set([...ctx.holidays, '2026-12-14']);
    const r = checkSendable(ctx);
    expect(r).toEqual({
      ok: false,
      reasons: ['holiday'],
      retryAt: new Date('2026-12-15T04:30:00Z'),
    });
  });
});
