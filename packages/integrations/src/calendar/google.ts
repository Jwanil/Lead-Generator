/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 17 implements this */
import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import { NotImplementedError } from '../not-implemented';
import type { Booking, CalendarClient } from './types';

export class GoogleCalendarClient implements CalendarClient {
  constructor(
    private readonly o: {
      calendarId: string;
      oauth: GoogleOAuth;
      usage: UsageRecorder;
      fetchImpl?: typeof fetch;
    },
  ) {}
  async listBookings(updatedSince: Date): Promise<Booking[]> {
    throw new NotImplementedError('GoogleCalendarClient.listBookings');
  }
}
