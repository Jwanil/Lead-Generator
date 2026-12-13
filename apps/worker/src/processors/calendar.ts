import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import { recordActivity } from '@leadgen/db/repo/activity';
import {
  calendarCursor,
  leadForAttendee,
  recordMeeting,
  saveCalendarCursor,
} from '@leadgen/db/repo/replies';
import { applyStageEvent } from '@leadgen/db/repo/stages';
import type { Processor, WorkerDeps } from '../deps';

const DEFAULT_LOOKBACK_MS = 7 * 24 * 3600_000;

/**
 * Polls bookings changed since the saved cursor and matches each to the lead whose contact
 * we emailed. A booking with no matching attendee is ignored. Re-polling is harmless: the
 * calendar event id is unique, so a booking is recorded once.
 */
export function createCalendarProcessor(deps: WorkerDeps): Processor<'calendar'> {
  return async () => {
    const { db } = deps;
    const since =
      (await calendarCursor(db)) ?? new Date(deps.now().getTime() - DEFAULT_LOOKBACK_MS);
    const bookings = await deps.integrations.calendar.listBookings(since);
    let latest: Date | null = null;
    for (const b of bookings) {
      if (!latest || b.updatedAt > latest) latest = b.updatedAt;
      let match: { leadId: string; contactId: string } | null = null;
      for (const email of b.attendeeEmails) {
        match = await leadForAttendee(db, email);
        if (match) break;
      }
      if (!match) continue;
      const m = match;
      const created = await db.transaction(async (tx) => {
        const inserted = await recordMeeting(tx, {
          leadId: m.leadId,
          contactId: m.contactId,
          startsAt: b.startsAt,
          source: 'calendar',
          calendarEventId: b.eventId,
        });
        if (!inserted) return false;
        await applyStageEvent(tx, { leadId: m.leadId, event: 'meeting_booked', actor: 'system' });
        await recordActivity(tx, {
          leadId: m.leadId,
          actor: 'system',
          type: ACTIVITY_TYPES.meetingBooked,
          payload: { eventId: b.eventId, startsAt: b.startsAt.toISOString() },
        });
        return true;
      });
      if (created) {
        await deps.enqueue(
          'score',
          'lead',
          { leadId: m.leadId, trigger: 'meeting' },
          { jobId: `score.meeting.${b.eventId}` },
        );
      }
    }
    if (latest) await saveCalendarCursor(db, latest);
  };
}
