import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activity, lead, meeting } from '@leadgen/db';
import { calendarCursor } from '@leadgen/db/repo/replies';
import { insertCompanyLead, insertContact, insertMessage, resetData } from '@leadgen/db/testing';
import { FakeCalendarClient } from '@leadgen/integrations/calendar';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createCalendarProcessor } from './calendar';

let deps: TestWorkerDeps;
afterEach(() => deps.close());
beforeEach(() => undefined);

describe.each(['IN', 'US'] as const)('calendar (%s)', (preset) => {
  it('records one meeting per booking, moves the stage and saves the cursor', async () => {
    const updatedAt = new Date('2026-12-12T08:00:00Z');
    const bookings = [
      {
        eventId: 'ev1',
        startsAt: new Date('2026-12-20T10:00:00Z'),
        attendeeEmails: ['stranger@nowhere.example', 'owner@biz.example'],
        updatedAt,
      },
      {
        eventId: 'ev2',
        startsAt: new Date('2026-12-21T10:00:00Z'),
        attendeeEmails: ['nobody@unknown.example'],
        updatedAt: new Date('2026-12-11T08:00:00Z'),
      },
    ];
    deps = await createTestWorkerDeps({
      integrations: { calendar: new FakeCalendarClient({ bookings }) },
    });
    await resetData(deps.db);
    const { lead: l, company } = await insertCompanyLead(deps.db, preset, {
      lead: { stage: 'contacted' },
    });
    const c = await insertContact(deps.db, { companyId: company.id, email: 'owner@biz.example' });
    await insertMessage(deps.db, { leadId: l.id, contactId: c.id, direction: 'out' });
    const run = () => runJob(createCalendarProcessor(deps), 'poll', {});
    await run();
    await run();
    const rows = await deps.db.select().from(meeting);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'calendar', calendarEventId: 'ev1', contactId: c.id });
    expect((await deps.db.select().from(lead).where(eq(lead.id, l.id)))[0]!.stage).toBe(
      'meeting_booked',
    );
    const a = await deps.db.select().from(activity).where(eq(activity.leadId, l.id));
    expect(a.filter((x) => x.type === 'meeting.booked')).toHaveLength(1);
    expect(deps.enqueued.filter((j) => j.queue === 'score')).toEqual([
      expect.objectContaining({ data: { leadId: l.id, trigger: 'meeting' } }),
    ]);
    expect((await calendarCursor(deps.db))?.toISOString()).toBe(updatedAt.toISOString());
  });
});
