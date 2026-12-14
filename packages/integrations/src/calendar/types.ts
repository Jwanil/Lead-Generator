export interface Booking {
  eventId: string;
  startsAt: Date;
  attendeeEmails: string[];
  updatedAt: Date;
}
export interface CalendarClient {
  listBookings(updatedSince: Date): Promise<Booking[]>;
}
