// Recipient-time maths for send windows. Pure: every function takes the instant it reasons
// about; nothing reads the clock. All zone handling goes through Intl, so DST follows the
// IANA database (e.g. America/Chicago moves to CDT on 2026-03-08).

type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

const WEEKDAY: Record<string, IsoWeekday> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    // Throws RangeError for an unknown zone.
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: IsoWeekday;
}

function wall(at: Date, timeZone: string): Wall {
  if (Number.isNaN(at.getTime())) throw new RangeError('Invalid date');
  const parts: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(at)) parts[p.type] = p.value;
  const weekday = WEEKDAY[parts.weekday ?? ''];
  if (!weekday) throw new RangeError(`Unexpected weekday for zone ${timeZone}`);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    // Some engines still print midnight as 24 under h23; treat it as 0.
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday,
  };
}

/** True when `timeZone` is an IANA zone Intl recognises (no surrounding whitespace). */
export function isValidTimeZone(timeZone: string | null | undefined): timeZone is string {
  if (!timeZone || timeZone.trim() !== timeZone) return false;
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function localParts(
  at: Date,
  timeZone: string,
): { isoDate: string; isoWeekday: IsoWeekday; minutes: number } {
  const w = wall(at, timeZone);
  return {
    isoDate: `${String(w.year).padStart(4, '0')}-${pad2(w.month)}-${pad2(w.day)}`,
    isoWeekday: w.weekday,
    minutes: w.hour * 60 + w.minute,
  };
}

/** Zone offset in ms at `at` (local wall time minus UTC). */
function offsetMs(at: Date, timeZone: string): number {
  const w = wall(at, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

function parseIsoDate(isoDate: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new RangeError(`Invalid ISO date: ${isoDate}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) {
    throw new RangeError(`Invalid ISO date: ${isoDate}`);
  }
  return { y, m, d };
}

/** The UTC instant of `minutes` past local midnight on `isoDate` in `timeZone`. */
export function zonedTimeToUtc(isoDate: string, minutes: number, timeZone: string): Date {
  const { y, m, d } = parseIsoDate(isoDate);
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const first = offsetMs(new Date(guess), timeZone);
  let t = guess - first;
  const second = offsetMs(new Date(t), timeZone);
  if (second !== first) t = guess - second;
  return new Date(t);
}

/** `isoDate` plus `n` calendar days. */
export function addIsoDays(isoDate: string, n: number): string {
  const { y, m, d } = parseIsoDate(isoDate);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** ISO weekday (Monday 1 … Sunday 7) of a calendar date. */
export function isoWeekdayOf(isoDate: string): IsoWeekday {
  const { y, m, d } = parseIsoDate(isoDate);
  return (((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1) as IsoWeekday;
}

/** "10:00-18:00"; "00:00-24:00" allowed. Start must be before end. Throws RangeError. */
export function parseWindow(w: string): { startMin: number; endMin: number } {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(w);
  if (!match) throw new RangeError(`Invalid send window: ${JSON.stringify(w)}`);
  const [sh, sm, eh, em] = match.slice(1).map(Number) as [number, number, number, number];
  const valid = (h: number, m: number) => m < 60 && (h < 24 || (h === 24 && m === 0));
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (!valid(sh, sm) || !valid(eh, em) || startMin >= endMin || startMin >= 1440) {
    throw new RangeError(`Invalid send window: ${JSON.stringify(w)}`);
  }
  return { startMin, endMin };
}

/** Allowed weekday, not a holiday, and start <= local time < end (end is exclusive). */
export function isWithinSendWindow(
  at: Date,
  tz: string,
  sendDays: number[],
  window: string,
  holidays: ReadonlySet<string>,
): boolean {
  const { startMin, endMin } = parseWindow(window);
  const lp = localParts(at, tz);
  return (
    sendDays.includes(lp.isoWeekday) &&
    !holidays.has(lp.isoDate) &&
    lp.minutes >= startMin &&
    lp.minutes < endMin
  );
}

const SEARCH_DAYS = 21;

/**
 * The earliest instant at or after `at` that is inside the window: `at` itself when already
 * inside, today's start when before it, otherwise the next allowed non-holiday day's start.
 * Searches 21 local days ahead; null when nothing opens.
 */
export function nextSendWindowStart(
  at: Date,
  tz: string,
  sendDays: number[],
  window: string,
  holidays: ReadonlySet<string>,
): Date | null {
  const { startMin, endMin } = parseWindow(window);
  const lp = localParts(at, tz);
  let date = lp.isoDate;
  for (let i = 0; i <= SEARCH_DAYS; i++) {
    if (sendDays.includes(isoWeekdayOf(date)) && !holidays.has(date)) {
      if (i > 0) return zonedTimeToUtc(date, startMin, tz);
      if (lp.minutes < endMin) {
        if (lp.minutes >= startMin) return at;
        const start = zonedTimeToUtc(date, startMin, tz);
        return start.getTime() > at.getTime() ? start : at;
      }
    }
    date = addIsoDays(date, 1);
  }
  return null;
}

/**
 * `n` business days (allowed send days that are not holidays) after `from`, at the same
 * local time of day in `tz`.
 */
export function addBusinessDays(
  from: Date,
  n: number,
  tz: string,
  sendDays: number[],
  holidays: ReadonlySet<string>,
): Date {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`Invalid business day count: ${n}`);
  if (!sendDays.some((d) => Number.isInteger(d) && d >= 1 && d <= 7)) {
    throw new RangeError('No send days configured');
  }
  if (n === 0) return from;
  const lp = localParts(from, tz);
  let date = lp.isoDate;
  let count = 0;
  // Ten years of calendar days is far beyond any real holiday list.
  for (let i = 0; count < n; i++) {
    if (i > 3660) throw new RangeError('No business day found within ten years');
    date = addIsoDays(date, 1);
    if (sendDays.includes(isoWeekdayOf(date)) && !holidays.has(date)) count++;
  }
  return zonedTimeToUtc(date, lp.minutes, tz);
}
