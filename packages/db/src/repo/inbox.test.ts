import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';
import { activity, consent } from '../schema';
import {
  createTestDb,
  insertCompanyLead,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
  type Preset,
} from '../testing';
import { listInbox, recordConsent } from './inbox';

const { db, pool } = createTestDb();
beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

function cls(o: Partial<ClassifyReplyOutput> = {}): ClassifyReplyOutput {
  return {
    intent: 'interested',
    sentiment: 'positive',
    asks: { price: true, timeline: false, scope: false },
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
    ...o,
  };
}

async function reply(
  market: Preset,
  o: {
    stage?: 'replied' | 'contacted';
    msg?: Parameters<typeof insertMessage>[1] extends infer T ? Partial<T> : never;
  } = {},
) {
  const { lead } = await insertCompanyLead(db, market, { lead: { stage: o.stage ?? 'replied' } });
  const m = await insertMessage(db, {
    leadId: lead.id,
    direction: 'in',
    classification: cls(),
    ...o.msg,
  });
  return { lead, m };
}

describe('listInbox', () => {
  it('needs_action lists classified replies on replied leads with no sent reply since; bounces and auto-replies only under all', async () => {
    const a = await reply('US');
    const answered = await reply('IN');
    await insertMessage(db, {
      leadId: answered.lead.id,
      direction: 'out',
      sentAt: new Date(answered.m.receivedAt!.getTime() + 60_000),
    });
    const bounce = await reply('US', { msg: { isBounce: true, classification: null } });
    const auto = await reply('US', {
      msg: { isAutoReply: true, classification: cls({ intent: 'auto_reply' }) },
    });
    const contacted = await reply('US', { stage: 'contacted' });

    const needs = await listInbox(db, { filter: 'needs_action', limit: 50 });
    expect(needs.items.map((i) => i.messageId)).toEqual([a.m.id]);
    const all = await listInbox(db, { filter: 'all', limit: 50 });
    const ids = all.items.map((i) => i.messageId);
    for (const m of [a.m, answered.m, bounce.m, auto.m, contacted.m]) expect(ids).toContain(m.id);
    expect(all.items.find((i) => i.messageId === bounce.m.id)?.isBounce).toBe(true);
    expect(all.items.find((i) => i.messageId === auto.m.id)?.isAutoReply).toBe(true);
  });

  it('flags a Devanagari IN reply as non-English and lists it under non_english', async () => {
    const hi = await reply('IN', {
      msg: {
        bodyText: 'धन्यवाद, कृपया कीमत बताएं',
        nonEnglish: true,
        detectedLanguage: 'hin',
        classification: cls({ language: 'hin', non_english: true }),
      },
    });
    await reply('US');
    const r = await listInbox(db, { filter: 'non_english', limit: 50 });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      messageId: hi.m.id,
      nonEnglish: true,
      detectedLanguage: 'hin',
      country: 'IN',
    });
  });

  it('shows the pending suggested draft for a US interested reply, with chips data', async () => {
    const us = await reply('US');
    const d = await insertDraft(db, {
      leadId: us.lead.id,
      kind: 'reply',
      inReplyToMessageId: us.m.id,
    });
    const r = await listInbox(db, { filter: 'positive', limit: 50 });
    expect(r.items[0]).toMatchObject({
      intent: 'interested',
      sentiment: 'positive',
      asks: { price: true, timeline: false, scope: false },
      suggestedDraft: { id: d.id, status: 'pending_approval' },
      whatsappRequested: false,
      consentRecorded: false,
    });
  });

  it('filters by country and paginates with a cursor', async () => {
    const t0 = Date.now();
    const ms = [];
    for (let i = 0; i < 3; i++) {
      ms.push(await reply('US', { msg: { receivedAt: new Date(t0 - i * 60_000) } }));
    }
    await reply('IN');
    const p1 = await listInbox(db, { filter: 'all', country: 'US', limit: 2 });
    expect(p1.items.map((i) => i.messageId)).toEqual([ms[0]!.m.id, ms[1]!.m.id]);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await listInbox(db, {
      filter: 'all',
      country: 'US',
      limit: 2,
      cursor: p1.nextCursor!,
    });
    expect(p2.items.map((i) => i.messageId)).toEqual([ms[2]!.m.id]);
    expect(p2.nextCursor).toBeNull();
  });
});

describe('recordConsent', () => {
  it('stores the consent row and a consent.recorded activity', async () => {
    const { lead, m } = await reply('IN');
    const u = await insertUser(db, 'sales');
    const id = await recordConsent(db, {
      leadId: lead.id,
      contactId: null,
      phoneE164: '+919876500123',
      evidenceMessageId: m.id,
      userId: u.id,
    });
    const [row] = await db.select().from(consent).where(eq(consent.id, id));
    expect(row).toMatchObject({
      channel: 'whatsapp',
      phoneE164: '+919876500123',
      recordedBy: u.id,
      evidenceMessageId: m.id,
    });
    const acts = await db.select().from(activity).where(eq(activity.leadId, lead.id));
    expect(acts.map((a) => a.type)).toContain('consent.recorded');
    const r = await listInbox(db, { filter: 'all', limit: 5 });
    expect(r.items[0]?.consentRecorded).toBe(true);
  });
});
