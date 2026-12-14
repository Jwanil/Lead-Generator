// National holidays computed from rules. Decision: only holidays with fixed or rule-based
// dates ship here. Gazetted festival holidays (Diwali, Holi, Eid and so on) follow lunar
// calendars and change every year; admins enter them in the `holiday` table instead, so we
// never ship guessed dates.
import { addIsoDays, isoWeekdayOf } from './window';

type Holiday = { date: string; name: string };

const iso = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

/** The `n`th (1-based) ISO weekday `wd` of a month. */
function nthWeekday(y: number, m: number, wd: number, n: number): string {
  const first = iso(y, m, 1);
  const shift = (wd - isoWeekdayOf(first) + 7) % 7;
  return addIsoDays(first, shift + (n - 1) * 7);
}

/** The last ISO weekday `wd` of a month. */
function lastWeekday(y: number, m: number, wd: number): string {
  const last = iso(y, m + 1, 0);
  const back = (isoWeekdayOf(last) - wd + 7) % 7;
  return addIsoDays(last, -back);
}

/** US federal rule: Saturday is observed on Friday, Sunday on Monday. */
function observed(date: string, name: string): Holiday {
  const wd = isoWeekdayOf(date);
  if (wd === 6) return { date: addIsoDays(date, -1), name: `${name} (observed)` };
  if (wd === 7) return { date: addIsoDays(date, 1), name: `${name} (observed)` };
  return { date, name };
}

function usFederal(year: number): Holiday[] {
  const fixed = (y: number, m: number, d: number, name: string) => observed(iso(y, m, d), name);
  const list: Holiday[] = [
    fixed(year, 1, 1, "New Year's Day"),
    { date: nthWeekday(year, 1, 1, 3), name: 'Martin Luther King Jr. Day' },
    { date: nthWeekday(year, 2, 1, 3), name: "Presidents' Day" },
    { date: lastWeekday(year, 5, 1), name: 'Memorial Day' },
    ...(year >= 2021 ? [fixed(year, 6, 19, 'Juneteenth')] : []),
    fixed(year, 7, 4, 'Independence Day'),
    { date: nthWeekday(year, 9, 1, 1), name: 'Labor Day' },
    { date: nthWeekday(year, 10, 1, 2), name: 'Columbus Day' },
    fixed(year, 11, 11, 'Veterans Day'),
    { date: nthWeekday(year, 11, 4, 4), name: 'Thanksgiving Day' },
    fixed(year, 12, 25, 'Christmas Day'),
    // A Saturday New Year's Day of the next year is observed on Dec 31 of this year.
    fixed(year + 1, 1, 1, "New Year's Day"),
  ];
  return list.filter((h) => h.date.startsWith(`${year}-`));
}

function inNational(year: number): Holiday[] {
  return [
    { date: iso(year, 1, 26), name: 'Republic Day' },
    { date: iso(year, 8, 15), name: 'Independence Day' },
    { date: iso(year, 10, 2), name: 'Gandhi Jayanti' },
  ];
}

/** Rule-based national holidays falling in `year`, sorted by date. [] for other countries. */
export function nationalHolidays(country: string, year: number): Holiday[] {
  const c = country.trim().toUpperCase();
  const list = c === 'US' ? usFederal(year) : c === 'IN' ? inNational(year) : [];
  return list.sort((a, b) => a.date.localeCompare(b.date));
}
