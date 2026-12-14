import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { approvalHash } from '@leadgen/core/compliance';
import { activity, draft as draftTable, message as messageTable } from '../schema';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
  type Preset,
} from '../testing';
import {
  inFlightSendCounts,
  insertOutboundMessage,
  lockDraftForSend,
  lockMailboxSendSlot,
  markDraftStatus,
  outboundMessageForDraft,
  sweepableApprovedDrafts,
} from './send';

const { db, pool } = createTestDb();

beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

const MARKETS: Preset[] = ['IN', 'US'];

async function scenario(
  market: Preset,
  o: { campaign?: boolean; stage?: 'approved_to_contact' | 'contacted' | 'replied' } = {},
) {
  const reviewer = await insertUser(db, 'reviewer');
  const { company, lead, campaign } = await insertCompanyLead(db, market, {
    campaign: o.campaign ?? true,
    lead: { stage: o.stage ?? 'approved_to_contact' },
  });
  const contact = await insertContact(db, {
    companyId: company.id,
    email: `Info-${randomUUID().slice(0, 8)}@${company.domain}`,
    emailSourceUrl: `https://${company.domain}/contact`,
  });
  const subject = 'A quick idea for your website';
  const body = 'Hello,\n\nWe build simple booking pages.';
  const draft = await insertDraft(db, {
    leadId: lead.id,
    contactId: contact.id,
    subject,
    body,
    status: 'approved',
    reviewerUserId: reviewer.id,
    approvedAt: new Date(),
    approvedHash: approvalHash(subject, body),
  });
  return { company, lead, campaign, contact, draft };
}

/** Runs fn in a transaction that gives up after 200 ms waiting for a lock. */
const withLockTimeout = <T>(
  fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>,
) =>
  db.transaction(async (tx) => {
    await tx.execute(sql.raw(`SET LOCAL lock_timeout = '200ms'`));
    return fn(tx);
  });

describe.each(MARKETS)('repo/send (%s)', (market) => {
  it('sweepableApprovedDrafts: approved with a contact, never sending, not last blocked for good', async () => {
    const s = await scenario(market);
    const extra = (o: Partial<typeof draftTable.$inferInsert>) =>
      insertDraft(db, {
        leadId: s.lead.id,
        contactId: s.contact.id,
        status: 'approved',
        approvedAt: new Date(),
        ...o,
      });
    const sending = await extra({ status: 'sending' });
    const pending = await extra({ status: 'pending_approval', approvedAt: null });
    const noContact = await extra({ contactId: null });
    const killed = await extra({});
    const suppressed = await extra({});
    const suppressedThenDeferred = await extra({});
    const blocked = (draftId: string, type: string, reasons: string[], at: string) =>
      db.insert(activity).values({
        leadId: s.lead.id,
        actor: 'system',
        type,
        payload: { draftId, reasons },
        at: new Date(at),
      });
    await blocked(killed.id, 'send.blocked', ['kill_switch'], '2026-12-14T05:00:00Z');
    await blocked(suppressed.id, 'send.blocked', ['email_suppressed'], '2026-12-14T05:00:00Z');
    await blocked(sending.id, 'send.blocked', ['kill_switch'], '2026-12-14T05:00:00Z');
    await blocked(
      suppressedThenDeferred.id,
      'send.blocked',
      ['email_suppressed'],
      '2026-12-14T05:00:00Z',
    );
    await blocked(
      suppressedThenDeferred.id,
      'send.deferred',
      ['outside_window'],
      '2026-12-14T05:10:00Z',
    );
    const ids = await sweepableApprovedDrafts(db);
    expect(new Set(ids)).toEqual(new Set([s.draft.id, killed.id, suppressedThenDeferred.id]));
    for (const id of [sending.id, pending.id, noContact.id, suppressed.id])
      expect(ids).not.toContain(id);
  });

  it('lockDraftForSend returns the draft with contact, country and no threading for a first touch', async () => {
    const s = await scenario(market);
    const d = await db.transaction((tx) => lockDraftForSend(tx, s.draft.id));
    expect(d).toMatchObject({
      id: s.draft.id,
      leadId: s.lead.id,
      contactId: s.contact.id,
      kind: 'first_touch',
      status: 'approved',
      subject: s.draft.subject,
      body: s.draft.body,
      model: 'claude-sonnet-5-5',
      provider: 'fake',
      promptVersion: 'draft.v1',
      followUpNumber: null,
      contactEmail: s.contact.email,
      emailSourceUrl: s.contact.emailSourceUrl,
      country: market,
      replyTo: null,
      firstTouch: null,
    });
  });

  it('lockDraftForSend returns null for a missing draft or one without a contact', async () => {
    const s = await scenario(market);
    expect(await db.transaction((tx) => lockDraftForSend(tx, randomUUID()))).toBeNull();
    const noContact = await insertDraft(db, { leadId: s.lead.id, status: 'approved' });
    expect(await db.transaction((tx) => lockDraftForSend(tx, noContact.id))).toBeNull();
  });

  it('lockDraftForSend holds a row lock until the transaction ends', async () => {
    const s = await scenario(market);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const t1 = db.transaction(async (tx) => {
      await lockDraftForSend(tx, s.draft.id);
      locked();
      await held;
    });
    await isLocked;
    await expect(withLockTimeout((tx) => lockDraftForSend(tx, s.draft.id))).rejects.toThrow();
    release();
    await t1;
    expect(await withLockTimeout((tx) => lockDraftForSend(tx, s.draft.id))).not.toBeNull();
  });

  it('lockDraftForSend threads a reply on the inbound message and a follow-up on the first touch', async () => {
    const s = await scenario(market, { stage: 'replied' });
    await markDraftStatus(db, s.draft.id, 'sent');
    const first = await insertMessage(db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      direction: 'out',
      draftId: s.draft.id,
      mailboxId: market.toLowerCase(),
      sentAt: new Date('2026-12-01T06:00:00Z'),
    });
    const inbound = await insertMessage(db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      direction: 'in',
      threadId: first.threadId,
      inReplyTo: first.rfcMessageId,
      references: [first.rfcMessageId!],
      mailboxId: market.toLowerCase(),
    });
    const reply = await insertDraft(db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      kind: 'reply',
      subject: 'Re: A quick idea for your website',
      inReplyToMessageId: inbound.id,
    });
    const followUp = await insertDraft(db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      kind: 'follow_up',
      followUpNumber: 1,
    });
    const r = await db.transaction((tx) => lockDraftForSend(tx, reply.id));
    expect(r?.replyTo).toEqual({
      rfcMessageId: inbound.rfcMessageId,
      threadId: first.threadId,
      references: [first.rfcMessageId],
    });
    const f = await db.transaction((tx) => lockDraftForSend(tx, followUp.id));
    expect(f?.followUpNumber).toBe(1);
    expect(f?.firstTouch).toEqual({ rfcMessageId: first.rfcMessageId, threadId: first.threadId });
  });

  it('markDraftStatus sets the status', async () => {
    const s = await scenario(market);
    await markDraftStatus(db, s.draft.id, 'sending');
    const [row] = await db.select().from(draftTable).where(eq(draftTable.id, s.draft.id));
    expect(row?.status).toBe('sending');
  });

  it('insertOutboundMessage writes one out row (idempotent per provider id) and outboundMessageForDraft finds it', async () => {
    const s = await scenario(market);
    const mailboxId = market.toLowerCase();
    expect(await outboundMessageForDraft(db, s.draft.id)).toBeNull();
    const sentAt = new Date('2026-12-14T05:30:00Z');
    const args = {
      leadId: s.lead.id,
      contactId: s.contact.id,
      draftId: s.draft.id,
      mailboxId,
      result: {
        providerMsgId: 'fake-1',
        threadId: 'fake-thread-1',
        rfcMessageId: '<1@example.com>',
      },
      email: {
        mailboxId,
        from: `outreach-${mailboxId}@example.com`,
        to: s.contact.email,
        subject: s.draft.subject,
        text: `${s.draft.body}\n\n--\nfooter`,
        headers: {},
      },
      toEmail: s.contact.email,
      model: 'claude-sonnet-5-5',
      provider: 'fake',
      promptVersion: 'draft.v1',
      sentAt,
    };
    const id = await insertOutboundMessage(db, args);
    expect(await insertOutboundMessage(db, args)).toBe(id);
    expect(await outboundMessageForDraft(db, s.draft.id)).toBe(id);
    const rows = await db.select().from(messageTable).where(eq(messageTable.draftId, s.draft.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      direction: 'out',
      mailboxId,
      providerMsgId: 'fake-1',
      rfcMessageId: '<1@example.com>',
      threadId: 'fake-thread-1',
      toEmail: s.contact.email,
      toDomain: s.company.domain,
      fromEmail: `outreach-${mailboxId}@example.com`,
      model: 'claude-sonnet-5-5',
      provider: 'fake',
      promptVersion: 'draft.v1',
      sentAt,
      references: [],
      inReplyTo: null,
    });
  });

  it('inFlightSendCounts counts other sending drafts without a message row', async () => {
    const a = await scenario(market);
    const b = await scenario(market);
    expect(await inFlightSendCounts(db, a.draft.id)).toEqual({
      mailboxNewContacts: 0,
      country: 0,
      campaign: 0,
      domain: 0,
    });
    await markDraftStatus(db, b.draft.id, 'sending');
    await markDraftStatus(db, a.draft.id, 'sending');
    expect(await inFlightSendCounts(db, a.draft.id)).toEqual({
      mailboxNewContacts: 1,
      country: 1,
      campaign: 0,
      domain: 0,
    });
    // Once b's message row exists it is counted by loadSendContext instead.
    await insertMessage(db, { leadId: b.lead.id, direction: 'out', draftId: b.draft.id });
    expect((await inFlightSendCounts(db, a.draft.id)).country).toBe(0);
  });

  it('inFlightSendCounts counts the same campaign and recipient domain', async () => {
    const a = await scenario(market);
    const other = await insertContact(db, {
      companyId: a.company.id,
      email: `sales@${a.company.domain!.toUpperCase()}`,
    });
    const d2 = await insertDraft(db, {
      leadId: a.lead.id,
      contactId: other.id,
      kind: 'follow_up',
      status: 'sending',
    });
    expect(d2.status).toBe('sending');
    expect(await inFlightSendCounts(db, a.draft.id)).toEqual({
      mailboxNewContacts: 0,
      country: 1,
      campaign: 1,
      domain: 1,
    });
    const otherMarket: Preset = market === 'IN' ? 'US' : 'IN';
    const elsewhere = await scenario(otherMarket);
    expect(await inFlightSendCounts(db, elsewhere.draft.id)).toEqual({
      mailboxNewContacts: 0,
      country: 0,
      campaign: 0,
      domain: 0,
    });
  });

  it("lockMailboxSendSlot serialises the country's mailbox and leaves the other mailbox free", async () => {
    const mailboxId = market.toLowerCase();
    const otherMarket: Preset = market === 'IN' ? 'US' : 'IN';
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const t1 = db.transaction(async (tx) => {
      expect(await lockMailboxSendSlot(tx, market)).toBe(mailboxId);
      locked();
      await held;
    });
    await isLocked;
    await expect(withLockTimeout((tx) => lockMailboxSendSlot(tx, market))).rejects.toThrow();
    expect(await withLockTimeout((tx) => lockMailboxSendSlot(tx, otherMarket))).toBe(
      otherMarket.toLowerCase(),
    );
    release();
    await t1;
    expect(await withLockTimeout((tx) => lockMailboxSendSlot(tx, market))).toBe(mailboxId);
    expect(await lockMailboxSendSlot(db, 'DE')).toBeNull();
  });
});
