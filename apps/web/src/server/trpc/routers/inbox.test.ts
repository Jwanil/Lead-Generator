import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { consent, meeting, message, lead as leadTable } from '@leadgen/db';
import {
  createTestDb,
  insertCompanyLead,
  insertDraft,
  insertMessage,
  resetData,
  type Preset,
} from '@leadgen/db/testing';
import { activity } from '@leadgen/db';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

const classification = {
  intent: 'interested',
  sentiment: 'positive',
  asks: { price: false, timeline: true, scope: false },
  wants_whatsapp: true,
  language: 'en',
  non_english: false,
};

async function seed(market: Preset) {
  const { lead } = await insertCompanyLead(db, market, { lead: { stage: 'replied' } });
  const m = await insertMessage(db, { leadId: lead.id, direction: 'in', classification });
  return { lead, m };
}

describe('inbox router', () => {
  it('list and thread are open to a viewer; a signed-out caller is UNAUTHORIZED', async () => {
    const { lead, m } = await seed('US');
    const v = await createTestCaller({ db, role: 'viewer' });
    const l = await v.caller.inbox.list({ filter: 'needs_action' });
    expect(l.items.map((i) => i.messageId)).toEqual([m.id]);
    const t = await v.caller.inbox.thread({ leadId: lead.id });
    expect(t.messages).toHaveLength(1);
    const anon = await createTestCaller({ db, role: null });
    await expect(anon.caller.inbox.list({ filter: 'all' })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('thread returns the body as plain text unchanged (never HTML)', async () => {
    const { lead } = await seed('US');
    await db
      .update(message)
      .set({ bodyText: '<img src="https://evil.example/x.png"> hi' })
      .where(eq(message.leadId, lead.id));
    const s = await createTestCaller({ db, role: 'sales' });
    const t = await s.caller.inbox.thread({ leadId: lead.id });
    expect(t.messages[0]?.bodyText).toBe('<img src="https://evil.example/x.png"> hi');
  });

  it('recordConsent stores E.164 for staff and raises BAD_REQUEST on an invalid number', async () => {
    const { lead, m } = await seed('IN');
    const s = await createTestCaller({ db, role: 'sales' });
    await s.caller.inbox.recordConsent({
      leadId: lead.id,
      phone: '+91 98765 00123',
      evidenceMessageId: m.id,
    });
    const [row] = await db.select().from(consent).where(eq(consent.leadId, lead.id));
    expect(row).toMatchObject({
      phoneE164: '+919876500123',
      recordedBy: s.userId,
      evidenceMessageId: m.id,
    });
    const acts = await db.select().from(activity).where(eq(activity.leadId, lead.id));
    expect(acts.map((a) => a.type)).toContain('consent.recorded');
    await expect(
      s.caller.inbox.recordConsent({ leadId: lead.id, phone: '12345', evidenceMessageId: m.id }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('a viewer cannot record consent, reclassify or mark a meeting', async () => {
    const { lead, m } = await seed('IN');
    const v = await createTestCaller({ db, role: 'viewer' });
    await expect(
      v.caller.inbox.recordConsent({
        leadId: lead.id,
        phone: '+919876500123',
        evidenceMessageId: m.id,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(v.caller.inbox.reclassify({ messageId: m.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      v.caller.inbox.markMeeting({ leadId: lead.id, startsAt: new Date() }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await db.select().from(consent)).toHaveLength(0);
  });

  it('markMeeting inserts a manual meeting, moves the stage and enqueues score (meeting)', async () => {
    const { lead } = await seed('US');
    const s = await createTestCaller({ db, role: 'reviewer' });
    const startsAt = new Date('2026-12-20T15:00:00Z');
    await s.caller.inbox.markMeeting({ leadId: lead.id, startsAt });
    const [mt] = await db.select().from(meeting).where(eq(meeting.leadId, lead.id));
    expect(mt).toMatchObject({ source: 'manual', calendarEventId: null });
    const [l] = await db.select().from(leadTable).where(eq(leadTable.id, lead.id));
    expect(l?.stage).toBe('meeting_booked');
    expect(s.enqueued.filter((j) => j.queue === 'score')).toEqual([
      expect.objectContaining({ data: { leadId: lead.id, trigger: 'meeting' } }),
    ]);
  });

  it('reclassify clears the classification and enqueues classify-reply with a fresh id', async () => {
    const { m } = await seed('US');
    const s = await createTestCaller({ db, role: 'sales' });
    await s.caller.inbox.reclassify({ messageId: m.id });
    const [row] = await db.select().from(message).where(eq(message.id, m.id));
    expect(row?.classification).toBeNull();
    expect(s.enqueued).toHaveLength(1);
    const job = s.enqueued[0]!;
    expect(job.queue).toBe('classify-reply');
    expect(job.data).toEqual({ messageId: m.id });
    expect(job.opts?.jobId).toMatch(new RegExp(`^classify\\.${m.id}\\.r\\d+$`));
  });

  it('list shows the pending suggested draft', async () => {
    const { lead, m } = await seed('US');
    const d = await insertDraft(db, { leadId: lead.id, kind: 'reply', inReplyToMessageId: m.id });
    const s = await createTestCaller({ db, role: 'sales' });
    const l = await s.caller.inbox.list({ filter: 'all' });
    expect(l.items[0]?.suggestedDraft).toEqual({ id: d.id, status: 'pending_approval' });
  });
});
