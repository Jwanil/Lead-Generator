import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertMessage,
  resetData,
} from '../testing';
import {
  calendarCursor,
  leadForAttendee,
  loadReplyForClassification,
  notificationLabel,
  recordMeeting,
  saveCalendarCursor,
  saveClassification,
} from './replies';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const cls = (over: Partial<ClassifyReplyOutput> = {}): ClassifyReplyOutput => ({
  intent: 'interested',
  sentiment: 'positive',
  asks: { price: false, timeline: false, scope: false },
  budget_mentioned: false,
  decision_maker_present: false,
  not_now_until: null,
  objections: [],
  language: 'en',
  non_english: false,
  suggested_next_action: 'reply',
  suggested_reply: null,
  wants_whatsapp: false,
  wants_meeting_link: false,
  ...over,
});

describe.each(['IN', 'US'] as const)('replies repo (%s)', (preset) => {
  it('loads a reply with our last outbound mail and saves its classification', async () => {
    const { lead: l, company: co } = await insertCompanyLead(db, preset);
    await insertMessage(db, { leadId: l.id, direction: 'out', bodyText: 'Our pitch' });
    const m = await insertMessage(db, { leadId: l.id, direction: 'in', bodyText: 'Tell me more' });
    const r = await loadReplyForClassification(db, m.id);
    expect(r).toMatchObject({
      leadId: l.id,
      country: co.country,
      text: 'Tell me more',
      classified: false,
      previousOutbound: 'Our pitch',
    });
    await saveClassification(db, m.id, cls({ language: 'hi', non_english: true }), {
      model: 'claude-haiku-5-5',
      provider: 'fake',
      promptVersion: 'classify-reply.v1',
    });
    const after = await loadReplyForClassification(db, m.id);
    expect(after).toMatchObject({ classified: true, nonEnglish: true });
  });

  it('returns null for an outbound or unknown message', async () => {
    const { lead: l } = await insertCompanyLead(db, preset);
    const out = await insertMessage(db, { leadId: l.id, direction: 'out' });
    expect(await loadReplyForClassification(db, out.id)).toBeNull();
  });

  it('labels places-named leads by city and manual ones by name', async () => {
    const a = await insertCompanyLead(db, preset);
    const m = await insertMessage(db, { leadId: a.lead.id, direction: 'in' });
    await saveClassification(db, m.id, cls(), { model: 'x', provider: 'fake', promptVersion: 'v' });
    const la = await notificationLabel(db, a.lead.id);
    expect(la.label).toBe(`Lead in ${a.company.city}`);
    expect(la.intent).toBe('interested');
    const b = await insertCompanyLead(db, preset, { company: { nameSource: 'manual' } });
    expect((await notificationLabel(db, b.lead.id)).label).toBe(b.company.name);
  });

  it('keeps the calendar cursor and matches attendees to the latest outbound lead', async () => {
    expect(await calendarCursor(db)).toBeNull();
    const at = new Date('2026-12-01T10:00:00Z');
    await saveCalendarCursor(db, at);
    await saveCalendarCursor(db, new Date('2026-12-02T10:00:00Z'));
    expect((await calendarCursor(db))?.toISOString()).toBe('2026-12-02T10:00:00.000Z');

    const { lead: l, company: co } = await insertCompanyLead(db, preset);
    const c = await insertContact(db, { companyId: co.id, email: 'Owner@Biz.example' });
    expect(await leadForAttendee(db, 'owner@biz.example')).toBeNull();
    await insertMessage(db, { leadId: l.id, contactId: c.id, direction: 'out' });
    expect(await leadForAttendee(db, 'owner@biz.EXAMPLE')).toEqual({
      leadId: l.id,
      contactId: c.id,
    });
    const m = { leadId: l.id, contactId: c.id, startsAt: at, source: 'calendar' as const };
    expect(await recordMeeting(db, { ...m, calendarEventId: 'ev1' })).toBe(true);
    expect(await recordMeeting(db, { ...m, calendarEventId: 'ev1' })).toBe(false);
  });
});
