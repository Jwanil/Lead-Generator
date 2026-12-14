import { and, between, eq } from 'drizzle-orm';
import { nationalHolidays } from '@leadgen/core/compliance';
import { holiday } from '../schema';
import type { DbOrTx } from './activity';

/**
 * Holiday dates (YYYY-MM-DD) for `country` between `fromIso` and `toIso`, both inclusive:
 * the rule-based national holidays from @leadgen/core merged with admin-entered rows of the
 * `holiday` table (festival dates that change every year).
 */
export async function holidaySet(
  db: DbOrTx,
  country: string,
  fromIso: string,
  toIso: string,
): Promise<Set<string>> {
  const c = country.trim().toUpperCase();
  const out = new Set<string>();
  const fromYear = Number(fromIso.slice(0, 4));
  const toYear = Number(toIso.slice(0, 4));
  for (let y = fromYear; y <= toYear; y++) {
    for (const h of nationalHolidays(c, y)) {
      if (h.date >= fromIso && h.date <= toIso) out.add(h.date);
    }
  }
  const rows = await db
    .select({ date: holiday.date })
    .from(holiday)
    .where(and(eq(holiday.country, c), between(holiday.date, fromIso, toIso)));
  for (const r of rows) out.add(r.date);
  return out;
}
