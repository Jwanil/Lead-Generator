import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Booking, CalendarClient } from './types';

/**
 * Reads `bookings` or `<bookingsDir>/*.json`. Each file is a Booking written with
 * JSON.stringify, so `startsAt` and `updatedAt` arrive as ISO strings and must be revived.
 */
export class FakeCalendarClient implements CalendarClient {
  constructor(private readonly o: { bookings?: Booking[]; bookingsDir?: string | null } = {}) {}

  async listBookings(updatedSince: Date): Promise<Booking[]> {
    const all: Booking[] = [...(this.o.bookings ?? [])];
    const dir = this.o.bookingsDir;
    if (dir && existsSync(dir)) {
      for (const f of readdirSync(dir)
        .filter((n) => n.endsWith('.json'))
        .sort()) {
        const raw = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Omit<
          Booking,
          'startsAt' | 'updatedAt'
        > & { startsAt: string | Date; updatedAt: string | Date };
        all.push({
          ...raw,
          startsAt: new Date(raw.startsAt),
          updatedAt: new Date(raw.updatedAt),
        });
      }
    }
    return all.filter((b) => b.updatedAt.getTime() >= updatedSince.getTime());
  }
}
