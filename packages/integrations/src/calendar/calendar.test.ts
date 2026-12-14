import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryUsageTracker } from '@leadgen/core/usage';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { GoogleOAuth, GOOGLE_TOKEN_URL } from '../google/oauth';
import { server } from '../testing/msw';
import { FakeCalendarClient } from './fake';
import { GoogleCalendarClient } from './google';
import type { Booking } from './types';

const CAL = 'owner@leadgen.example';
const EVENTS_URL = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CAL)}/events`;

function client() {
  server.use(
    http.post(GOOGLE_TOKEN_URL, () => HttpResponse.json({ access_token: 'tok', expires_in: 3600 })),
  );
  const usage = new MemoryUsageTracker();
  const oauth = new GoogleOAuth({ clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  return { usage, c: new GoogleCalendarClient({ calendarId: CAL, oauth, usage }) };
}

describe('GoogleCalendarClient', () => {
  it('pages, filters and maps events', async () => {
    const urls: URL[] = [];
    server.use(
      http.get(EVENTS_URL, ({ request }) => {
        const url = new URL(request.url);
        urls.push(url);
        expect(request.headers.get('authorization')).toBe('Bearer tok');
        if (!url.searchParams.get('pageToken')) {
          return HttpResponse.json({
            nextPageToken: 'p2',
            items: [
              {
                id: 'e1',
                status: 'confirmed',
                start: { dateTime: '2026-03-10T10:00:00-05:00' },
                updated: '2026-03-01T00:00:00.000Z',
                attendees: [{ email: 'Lead@Biz.example' }, { email: CAL, self: true }],
              },
              {
                id: 'e2',
                status: 'confirmed',
                start: { dateTime: '2026-03-11T10:00:00Z' },
                updated: '2026-03-01T00:00:00Z',
              },
            ],
          });
        }
        return HttpResponse.json({
          items: [
            {
              id: 'e3',
              status: 'cancelled',
              start: { dateTime: '2026-03-12T10:00:00Z' },
              updated: '2026-03-02T00:00:00Z',
              attendees: [{ email: 'x@y.example' }],
            },
            {
              id: 'e4',
              start: { dateTime: '2026-03-13T10:00:00Z' },
              updated: '2026-03-02T00:00:00Z',
              attendees: [{ email: 'a@b.example' }],
            },
          ],
        });
      }),
    );
    const { c, usage } = client();
    const out = await c.listBookings(new Date('2026-02-28T00:00:00Z'));
    expect(out.map((b) => b.eventId)).toEqual(['e1', 'e4']);
    expect(out[0]).toEqual({
      eventId: 'e1',
      startsAt: new Date('2026-03-10T15:00:00Z'),
      attendeeEmails: ['lead@biz.example'],
      updatedAt: new Date('2026-03-01T00:00:00Z'),
    });
    expect(urls[0]?.searchParams.get('updatedMin')).toBe('2026-02-28T00:00:00.000Z');
    expect(urls[0]?.searchParams.get('singleEvents')).toBe('true');
    expect(urls[0]?.searchParams.get('showDeleted')).toBe('false');
    expect(urls[1]?.searchParams.get('pageToken')).toBe('p2');
    expect(usage.records.some((r) => r.provider === 'google_calendar')).toBe(true);
  });

  it('throws without leaking the token on non-2xx', async () => {
    server.use(http.get(EVENTS_URL, () => new HttpResponse('nope', { status: 500 })));
    const { c } = client();
    await expect(c.listBookings(new Date())).rejects.toThrow(/HTTP 500/);
  });
});

describe('FakeCalendarClient', () => {
  const b: Booking = {
    eventId: 'f1',
    startsAt: new Date('2026-03-10T10:00:00Z'),
    attendeeEmails: ['a@b.example'],
    updatedAt: new Date('2026-03-05T00:00:00Z'),
  };
  it('returns in-memory bookings updated since', async () => {
    const f = new FakeCalendarClient({ bookings: [b] });
    expect(await f.listBookings(new Date('2026-03-01T00:00:00Z'))).toEqual([b]);
    expect(await f.listBookings(new Date('2026-04-01T00:00:00Z'))).toEqual([]);
  });
  it('reads and revives *.json files from bookingsDir', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bookings-'));
    writeFileSync(join(dir, 'one.json'), JSON.stringify(b));
    writeFileSync(join(dir, 'ignore.txt'), 'x');
    const f = new FakeCalendarClient({ bookingsDir: dir });
    expect(await f.listBookings(new Date(0))).toEqual([b]);
  });
  it('returns [] with no config or a missing dir', async () => {
    expect(await new FakeCalendarClient().listBookings(new Date(0))).toEqual([]);
    expect(
      await new FakeCalendarClient({ bookingsDir: '/nonexistent/x' }).listBookings(new Date(0)),
    ).toEqual([]);
  });
});
