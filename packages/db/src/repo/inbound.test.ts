import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { InboundEmail } from '@leadgen/core/mail';
import { contact, draft, mailbox, message } from '../schema';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  resetData,
} from '../testing';
import {
  contactsByEmail,
  escalateContactStatus,
  inboundExists,
  insertInboundMessage,
  loadMailbox,
  matchInbound,
  outboundToContact,
  pendingClassification,
  rejectOpenDrafts,
  saveMailboxCursor,
  setContactStatus,
} from './inbound';
import { recordActivity } from './activity';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const NO_FLAGS = {
  isBounce: false,
  bounceType: null,
  isAutoReply: false,
  isComplaint: false,
  nonEnglish: false,
  detectedLanguage: null,
} as const;

function inbound(o: Partial<InboundEmail> = {}): InboundEmail {
  return {
    providerMsgId: `p-${randomUUID()}`,
    threadId: null,
    rfcMessageId: `<${randomUUID()}@reply.example>`,
    inReplyTo: null,
    references: [],
    from: 'someone@nowhere.example',
    to: ['outreach-in@example.com'],
    subject: 'Re: A quick idea',
    text: 'Sounds good.',
    headers: {},
    contentType: 'text/plain',
    receivedAt: new Date('2026-12-14T06:00:00Z'),
    deliveryStatus: null,
    feedbackReport: false,
    ...o,
  };
}

const PRESETS = [
  { preset: 'IN', mailboxId: 'in' },
  { preset: 'US', mailboxId: 'us' },
] as const;

async function contacted(
  preset: 'IN' | 'US',
  mailboxId: string,
  rfc = `<${randomUUID()}@x.example>`,
) {
  const { lead, company } = await insertCompanyLead(db, preset, { lead: { stage: 'contacted' } });
  const c = await insertContact(db, { companyId: company.id });
  const out = await insertMessage(db, {
    leadId: lead.id,
    contactId: c.id,
    direction: 'out',
    mailboxId,
    rfcMessageId: rfc,
    toEmail: c.email,
    sentAt: new Date('2026-12-10T05:30:00Z'),
  });
  return { lead, company, contact: c, out };
}

describe('mailbox', () => {
  it('loads a mailbox and saves its cursor', async () => {
    expect(await loadMailbox(db, 'in')).toEqual({
      id: 'in',
      country: 'IN',
      fromAddress: 'outreach-in@example.com',
      unsubscribeAddress: 'unsubscribe-in@example.com',
      pollCursor: null,
    });
    expect(await loadMailbox(db, 'nope')).toBeNull();
    const at = new Date('2026-12-14T05:30:00Z');
    await saveMailboxCursor(db, 'us', 'c-42', at);
    const [row] = await db.select().from(mailbox).where(eq(mailbox.id, 'us'));
    expect(row!.pollCursor).toBe('c-42');
    expect(row!.lastPolledAt).toEqual(at);
  });
});

describe.each(PRESETS)('matchInbound ($preset)', ({ preset, mailboxId }) => {
  it('matches by thread id, then header, then sender', async () => {
    const a = await contacted(preset, mailboxId);
    const thread = await matchInbound(db, mailboxId, inbound({ threadId: a.out.threadId }));
    expect(thread).toEqual({ leadId: a.lead.id, contactId: a.contact.id, via: 'thread' });

    const bare = a.out.rfcMessageId!.replace(/^<|>$/g, '');
    for (const e of [
      inbound({ inReplyTo: a.out.rfcMessageId }),
      inbound({ references: [`<other@x.example> <${bare}>`] }),
    ]) {
      expect(await matchInbound(db, mailboxId, e)).toEqual({
        leadId: a.lead.id,
        contactId: a.contact.id,
        via: 'header',
      });
    }
    const byFrom = await matchInbound(
      db,
      mailboxId,
      inbound({ from: `Owner <${a.contact.email.toUpperCase()}>` }),
    );
    expect(byFrom).toEqual({ leadId: a.lead.id, contactId: a.contact.id, via: 'from' });
  });

  it('matches only outbound mail of this mailbox, and returns null when unknown', async () => {
    const other = mailboxId === 'in' ? 'us' : 'in';
    const a = await contacted(preset, other);
    expect(
      await matchInbound(db, mailboxId, inbound({ inReplyTo: a.out.rfcMessageId })),
    ).toBeNull();
    expect(await matchInbound(db, mailboxId, inbound({ from: a.contact.email }))).toBeNull();
    expect(await matchInbound(db, mailboxId, inbound())).toBeNull();
  });

  it('by sender picks the most recent lead with outbound mail', async () => {
    const a = await contacted(preset, mailboxId);
    const { lead: l2 } = await insertCompanyLead(db, preset, { lead: { stage: 'contacted' } });
    // The same address is a contact of a second company that was mailed later.
    const c2 = await insertContact(db, { companyId: l2.companyId, email: a.contact.email });
    await insertMessage(db, {
      leadId: l2.id,
      contactId: c2.id,
      direction: 'out',
      mailboxId,
      toEmail: c2.email,
      sentAt: new Date('2026-12-12T05:30:00Z'),
    });
    expect(await matchInbound(db, mailboxId, inbound({ from: a.contact.email }))).toEqual({
      leadId: l2.id,
      contactId: c2.id,
      via: 'from',
    });
    const all = await contactsByEmail(db, a.contact.email.toUpperCase());
    expect(all.map((x) => x.contactId).sort()).toEqual([a.contact.id, c2.id].sort());
  });
});

describe.each(PRESETS)('contacts and messages ($preset)', ({ preset, mailboxId }) => {
  it('contactsByEmail lists only contacts that were sent mail', async () => {
    const a = await contacted(preset, mailboxId);
    const quiet = await insertContact(db, { companyId: a.company.id });
    expect(await contactsByEmail(db, a.contact.email)).toEqual([
      { contactId: a.contact.id, leadIds: [a.lead.id] },
    ]);
    expect(await contactsByEmail(db, quiet.email)).toEqual([]);
    expect(await outboundToContact(db, a.lead.id, a.contact.id)).toEqual({
      messageId: a.out.id,
      firstTouch: true,
    });
  });

  it('inserts an inbound message once per provider id', async () => {
    const a = await contacted(preset, mailboxId);
    const e = inbound({ from: `A <${a.contact.email}>`, inReplyTo: a.out.rfcMessageId });
    expect(await inboundExists(db, mailboxId, e.providerMsgId)).toBe(false);
    const id = await insertInboundMessage(db, {
      leadId: a.lead.id,
      contactId: a.contact.id,
      mailboxId,
      e,
      flags: { ...NO_FLAGS, nonEnglish: true, detectedLanguage: 'hin' },
    });
    expect(id).toEqual(expect.any(String));
    expect(await inboundExists(db, mailboxId, e.providerMsgId)).toBe(true);
    expect(
      await insertInboundMessage(db, {
        leadId: a.lead.id,
        contactId: a.contact.id,
        mailboxId,
        e,
        flags: NO_FLAGS,
      }),
    ).toBeNull();
    const rows = await db.select().from(message).where(eq(message.direction, 'in'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id,
      direction: 'in',
      mailboxId,
      providerMsgId: e.providerMsgId,
      fromEmail: a.contact.email,
      receivedAt: e.receivedAt,
      inReplyTo: a.out.rfcMessageId,
      nonEnglish: true,
      detectedLanguage: 'hin',
      isBounce: false,
    });
    // Recorded as received by the normal path, not yet classified.
    expect(await pendingClassification(db, mailboxId, e.providerMsgId)).toBeNull();
    await recordActivity(db, {
      leadId: a.lead.id,
      actor: 'system',
      type: 'email.received',
      payload: { messageId: id, via: 'header' },
    });
    expect(await pendingClassification(db, mailboxId, e.providerMsgId)).toBe(id);
  });

  it('sets and escalates contact status', async () => {
    const a = await contacted(preset, mailboxId);
    await escalateContactStatus(db, a.contact.id, 'unsubscribed');
    await escalateContactStatus(db, a.contact.id, 'bounced');
    const status = async () =>
      (await db.select().from(contact).where(eq(contact.id, a.contact.id)))[0]!.status;
    expect(await status()).toBe('unsubscribed');
    await escalateContactStatus(db, a.contact.id, 'do_not_contact');
    expect(await status()).toBe('do_not_contact');
    await setContactStatus(db, a.contact.id, 'active');
    expect(await status()).toBe('active');
  });

  it('rejects open drafts only', async () => {
    const a = await contacted(preset, mailboxId);
    const pending = await insertDraft(db, { leadId: a.lead.id, kind: 'follow_up' });
    const approved = await insertDraft(db, { leadId: a.lead.id, status: 'approved' });
    const sent = await insertDraft(db, { leadId: a.lead.id, status: 'sent' });
    const n = await rejectOpenDrafts(db, a.lead.id, 'other', 'system: superseded by reply');
    expect(n).toBe(2);
    const rows = await db.select().from(draft).where(eq(draft.leadId, a.lead.id));
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const d of [pending, approved]) {
      expect(byId.get(d.id)).toMatchObject({
        status: 'rejected',
        rejectionReason: 'other',
        reviewNote: 'system: superseded by reply',
      });
    }
    expect(byId.get(sent.id)!.status).toBe('sent');
  });
});
