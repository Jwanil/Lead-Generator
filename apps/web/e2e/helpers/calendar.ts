import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Booking } from '@leadgen/integrations/calendar';
import { E2E_DATA_DIR } from '../constants';

/** Puts a booking where FakeCalendarClient finds it: `<DATA_DIR>/fake-calendar/<eventId>.json`. */
export function dropBooking(b: Booking): void {
  const dir = join(E2E_DATA_DIR, 'fake-calendar');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${b.eventId}.json`), JSON.stringify(b, null, 2));
}
