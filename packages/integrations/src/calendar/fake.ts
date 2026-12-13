/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 17 implements this */
import { NotImplementedError } from '../not-implemented';
import type { Booking, CalendarClient } from './types';

/**
 * Reads `bookings` or `<bookingsDir>/*.json`. Each file is a Booking written with
 * JSON.stringify, so `startsAt` and `updatedAt` arrive as ISO strings and must be revived.
 */
export class FakeCalendarClient implements CalendarClient {
  constructor(private readonly o: { bookings?: Booking[]; bookingsDir?: string | null } = {}) {}
  async listBookings(updatedSince: Date): Promise<Booking[]> {
    throw new NotImplementedError('FakeCalendarClient.listBookings');
  }
}
