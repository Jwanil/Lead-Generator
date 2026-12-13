import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import type { Booking, CalendarClient } from './types';

interface CalEvent {
  id?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  updated?: string;
  attendees?: { email?: string; self?: boolean; resource?: boolean }[];
}

/**
 * Authorised Google API request. Retries once after a 401 with a fresh token. Errors carry the
 * HTTP status only: never the URL query, token or response body.
 */
async function googleFetch(
  oauth: GoogleOAuth,
  fetchImpl: typeof fetch,
  label: string,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${await oauth.accessToken()}`,
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    if (res.status === 401 && attempt === 0) {
      oauth.invalidate();
      continue;
    }
    if (!res.ok) throw new Error(`${label} failed: HTTP ${res.status}`);
    return res;
  }
}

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
    const fetchImpl = this.o.fetchImpl ?? fetch;
    const own = this.o.calendarId.toLowerCase();
    const out: Booking[] = [];
    let pageToken: string | undefined;
    do {
      const q = new URLSearchParams({
        updatedMin: updatedSince.toISOString(),
        singleEvents: 'true',
        showDeleted: 'false',
      });
      if (pageToken) q.set('pageToken', pageToken);
      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(this.o.calendarId)}/events?${q}`;
      const res = await googleFetch(this.o.oauth, fetchImpl, 'Google Calendar events.list', url);
      await this.o.usage.record({
        provider: 'google_calendar',
        endpoint: 'events.list',
        units: 1,
        costUsd: 0,
      });
      const json = (await res.json()) as { items?: CalEvent[]; nextPageToken?: string };
      for (const ev of json.items ?? []) {
        if (!ev.id || ev.status === 'cancelled') continue;
        const emails = (ev.attendees ?? [])
          .filter((a) => !a.self && !a.resource && a.email)
          .map((a) => (a.email as string).toLowerCase())
          .filter((e) => e !== own);
        if (emails.length === 0) continue;
        const start = ev.start?.dateTime ?? ev.start?.date;
        if (!start || !ev.updated) continue;
        out.push({
          eventId: ev.id,
          startsAt: new Date(start),
          attendeeEmails: [...new Set(emails)],
          updatedAt: new Date(ev.updated),
        });
      }
      pageToken = json.nextPageToken;
    } while (pageToken);
    return out;
  }
}
