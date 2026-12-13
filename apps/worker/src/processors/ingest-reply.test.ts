import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InboundEmail } from '@leadgen/core/mail';
import { activity, contact, draft, lead, mailbox, message, suppression } from '@leadgen/db';
import {
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  resetData,
} from '@leadgen/db/testing';
import { jobIds } from '@leadgen/integrations';
import { FakeMailboxPoller, type MailboxPoller } from '@leadgen/integrations/mail';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createIngestReplyProcessor } from './ingest-reply';

const FOOTER = "Reply 'unsubscribe' and we will not contact you again.";

/** Returns one scripted batch per poll and records the cursor each poll was given. */
class ScriptedPoller implements MailboxPoller {
  readonly cursors: (string | null)[] = [];
  constructor(
    readonly mailboxId: string,
    private readonly batches: InboundEmail[][],
  ) {}
  async poll(cursor: string | null) {
    this.cursors.push(cursor);
    const n = this.cursors.length;
    return { messages: this.batches[n - 1] ?? [], cursor: `c${n}` };
  }
}

const MARKETS = [
  { preset: 'IN', mailboxId: 'in', host: 'outreach-in.example' },
  { preset: 'US', mailboxId: 'us', host: 'outreach-us.example' },
] as const;
type Market = (typeof MARKETS)[number];

let deps: TestWorkerDeps;
let logLines: Record<string, unknown>[];

beforeEach(async () => {
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
  logLines = [];
  deps.logger = pino(
    { level: 'info' },
    new Writable({
      write(chunk: Buffer, _enc, cb) {
        logLines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
        cb();
      },
    }),
  );
});
afterEach(() => deps.close());

const uniq = () => randomUUID().slice(0, 8);

function inbound(o: Partial<InboundEmail> = {}): InboundEmail {
  return {
    providerMsgId: `p-${randomUUID()}`,
    threadId: null,
    rfcMessageId: `<${randomUUID()}@reply.example>`,
    inReplyTo: null,
    references: [],
    from: 'stranger@nowhere.example',
    to: ['outreach-in@example.com'],
    subject: 'Re: A quick idea for your website',
    text: 'Sounds interesting, what would a new site cost?',
    headers: {},
    contentType: 'text/plain',
    receivedAt: new Date('2026-12-14T06:00:00Z'),
    deliveryStatus: null,
    feedbackReport: false,
    ...o,
  };
}

/** A contacted lead with one sent first touch (and its draft) to one contact. */
async function contacted(m: Market, o: { rfc?: string; extraContact?: boolean } = {}) {
  const db = deps.db;
  const { lead: l, company } = await insertCompanyLead(db, m.preset, {
    lead: { stage: 'contacted' },
  });
  const c = await insertContact(db, {
    companyId: company.id,
    email: `owner-${uniq()}@${company.domain}`,
  });
  const other = o.extraContact
    ? await insertContact(db, { companyId: company.id, email: `info-${uniq()}@${company.domain}` })
    : null;
  const d = await insertDraft(db, { leadId: l.id, contactId: c.id, status: 'sent' });
  const out = await insertMessage(db, {
    leadId: l.id,
    contactId: c.id,
    draftId: d.id,
    direction: 'out',
    mailboxId: m.mailboxId,
    rfcMessageId: o.rfc ?? `<${uniq()}@${m.host}>`,
    toEmail: c.email,
    fromEmail: `outreach-${m.mailboxId}@example.com`,
    sentAt: new Date('2026-12-10T05:30:00Z'),
  });
  return { lead: l, company, contact: c, other, out };
}

function run(mailboxId: string, poller: MailboxPoller) {
  deps.integrations.pollers.set(mailboxId, poller);
  return runJob(createIngestReplyProcessor(deps), 'poll', { mailboxId });
}

const once = (mailboxId: string, messages: InboundEmail[]) =>
  run(mailboxId, new FakeMailboxPoller({ mailboxId, inboxDir: null, messages }));

const inMessages = () => deps.db.select().from(message).where(eq(message.direction, 'in'));
const leadRow = async (id: string) =>
  (await deps.db.select().from(lead).where(eq(lead.id, id)))[0]!;
const contactRow = async (id: string) =>
  (await deps.db.select().from(contact).where(eq(contact.id, id)))[0]!;
const acts = (leadId: string, type?: string) =>
  deps.db
    .select()
    .from(activity)
    .where(
      type
        ? and(eq(activity.leadId, leadId), eq(activity.type, type))
        : eq(activity.leadId, leadId),
    );
const suppressed = (email: string) =>
  deps.db.select().from(suppression).where(eq(suppression.email, email.toLowerCase()));
const jobsOn = (queue: string) => deps.enqueued.filter((j) => j.queue === queue);
const cursorOf = async (id: string) =>
  (await deps.db.select().from(mailbox).where(eq(mailbox.id, id)))[0]!.pollCursor;

describe.each(MARKETS)('normal replies ($preset)', (m) => {
  it('matches by In-Reply-To, moves the lead to replied and queues classification', async () => {
    const a = await contacted(m, { rfc: `<a1@${m.host}>` });
    const followUp = await insertDraft(deps.db, {
      leadId: a.lead.id,
      contactId: a.contact.id,
      kind: 'follow_up',
      followUpNumber: 1,
    });
    await once(m.mailboxId, [
      inbound({ from: `Owner <${a.contact.email}>`, inReplyTo: `<a1@${m.host}>` }),
    ]);

    const rows = await inMessages();
    expect(rows).toHaveLength(1);
    const msg = rows[0]!;
    expect(msg).toMatchObject({
      direction: 'in',
      leadId: a.lead.id,
      contactId: a.contact.id,
      mailboxId: m.mailboxId,
      fromEmail: a.contact.email,
      receivedAt: new Date('2026-12-14T06:00:00Z'),
      isBounce: false,
      nonEnglish: false,
    });
    const l = await leadRow(a.lead.id);
    expect(l.stage).toBe('replied');
    const stage = await acts(a.lead.id, 'stage.changed');
    expect(stage.map((s) => s.payload)).toEqual([
      { from: 'contacted', to: 'replied', event: 'reply_received' },
    ]);
    expect((await acts(a.lead.id, 'email.received')).map((x) => x.payload)).toEqual([
      { messageId: msg.id, via: 'header' },
    ]);
    expect(jobsOn('classify-reply')).toEqual([
      {
        queue: 'classify-reply',
        name: 'message',
        data: { messageId: msg.id },
        opts: { jobId: jobIds.classify(msg.id) },
      },
    ]);
    const [fu] = await deps.db.select().from(draft).where(eq(draft.id, followUp.id));
    expect(fu).toMatchObject({
      status: 'rejected',
      rejectionReason: 'other',
      reviewNote: 'system: superseded by reply',
    });
    expect(await cursorOf(m.mailboxId)).toBe('injected');
  });

  it('matches by sender only when there are no headers', async () => {
    const a = await contacted(m);
    await once(m.mailboxId, [inbound({ from: a.contact.email.toUpperCase() })]);
    const [msg] = await inMessages();
    expect((await acts(a.lead.id, 'email.received')).map((x) => x.payload)).toEqual([
      { messageId: msg!.id, via: 'from' },
    ]);
    expect((await leadRow(a.lead.id)).stage).toBe('replied');
  });

  it('Review Focus 1: a reply quoting our footer is a normal reply', async () => {
    const a = await contacted(m);
    await once(m.mailboxId, [
      inbound({
        from: a.contact.email,
        inReplyTo: a.out.rfcMessageId,
        text: `Yes, this sounds good. Can you call me on Monday?\n\nOn Mon, 14 Dec 2026, Outreach wrote:\n> Hello,\n> ${FOOTER}`,
      }),
    ]);
    expect(await suppressed(a.contact.email)).toHaveLength(0);
    expect((await leadRow(a.lead.id)).stage).toBe('replied');
    expect((await contactRow(a.contact.id)).status).toBe('active');
    expect(jobsOn('classify-reply')).toHaveLength(1);
  });

  it('Review Focus 4: the same provider id twice (one poll and the next) is ingested once', async () => {
    const a = await contacted(m);
    const e = inbound({ from: a.contact.email, inReplyTo: a.out.rfcMessageId });
    const poller = new ScriptedPoller(m.mailboxId, [[e, { ...e }], [{ ...e }]]);
    await run(m.mailboxId, poller);
    await run(m.mailboxId, poller);
    expect(poller.cursors).toEqual([null, 'c1']);
    expect(await inMessages()).toHaveLength(1);
    expect(jobsOn('classify-reply')).toHaveLength(1);
    expect(await acts(a.lead.id, 'stage.changed')).toHaveLength(1);
    expect(await acts(a.lead.id, 'email.received')).toHaveLength(1);
    expect(await cursorOf(m.mailboxId)).toBe('c2');
  });

  it('flags a Hindi reply as non-English; short texts are not flagged', async () => {
    const a = await contacted(m);
    const b = await contacted(m);
    const hindi = 'नमस्ते, हमें नई वेबसाइट चाहिए। कृपया कीमत बताइए और कब तक बन जाएगी?';
    await once(m.mailboxId, [
      inbound({ from: a.contact.email, inReplyTo: a.out.rfcMessageId, text: hindi }),
      inbound({ from: b.contact.email, inReplyTo: b.out.rfcMessageId, text: 'नमस्ते, कीमत?' }),
    ]);
    const rows = await inMessages();
    const byLead = new Map(rows.map((r) => [r.leadId, r]));
    expect(byLead.get(a.lead.id)).toMatchObject({ nonEnglish: true, detectedLanguage: 'hin' });
    expect(byLead.get(b.lead.id)).toMatchObject({ nonEnglish: false, detectedLanguage: null });
  });

  it('does not flag short English replies as another language', async () => {
    const a = await contacted(m);
    await once(m.mailboxId, [
      inbound({
        from: a.contact.email,
        inReplyTo: a.out.rfcMessageId,
        text: 'Great, send me the details please.',
      }),
    ]);
    const [msg] = await inMessages();
    expect(msg).toMatchObject({ nonEnglish: false, detectedLanguage: 'eng' });
  });

  it('stores nothing for an unknown sender, logs the message id only, and advances the cursor', async () => {
    const e = inbound({ from: `Stranger <stranger-${uniq()}@nowhere.example>` });
    await once(m.mailboxId, [e]);
    expect(await inMessages()).toHaveLength(0);
    expect(deps.enqueued).toHaveLength(0);
    const line = logLines.find((l) => l.providerMsgId === e.providerMsgId);
    expect(line).toMatchObject({ level: 30, mailboxId: m.mailboxId });
    expect(JSON.stringify(logLines)).not.toContain('nowhere.example');
    expect(await cursorOf(m.mailboxId)).toBe('injected');
  });
});

describe.each(MARKETS)('unsubscribes ($preset)', (m) => {
  const unsubAddress = `unsubscribe-${m.mailboxId}@example.com`;

  it.each([
    [
      'to the unsubscribe address',
      (from: string) => inbound({ from, to: [unsubAddress], subject: 'x', text: 'x' }),
    ],
    [
      'with subject "unsubscribe"',
      (from: string) => inbound({ from, subject: 'unsubscribe', text: '' }),
    ],
    [
      'with "unsubscribe" as the first line',
      (from: string) => inbound({ from, subject: 'Re: hi', text: 'Unsubscribe\n\nthanks' }),
    ],
  ])(
    '%s: suppresses, unsubscribes the contact, loses the lead, no classification',
    async (_n, make) => {
      const a = await contacted(m);
      const open = await insertDraft(deps.db, {
        leadId: a.lead.id,
        contactId: a.contact.id,
        kind: 'follow_up',
        status: 'approved',
      });
      await once(m.mailboxId, [make(a.contact.email)]);
      expect((await suppressed(a.contact.email)).map((s) => s.reason)).toEqual(['unsubscribed']);
      expect((await contactRow(a.contact.id)).status).toBe('unsubscribed');
      const l = await leadRow(a.lead.id);
      expect(l.stage).toBe('lost');
      expect(l.lostReason).toBe('unsubscribed');
      expect((await acts(a.lead.id, 'stage.changed')).map((s) => s.payload)).toEqual([
        { from: 'contacted', to: 'lost', event: 'unsubscribed' },
      ]);
      const [d] = await deps.db.select().from(draft).where(eq(draft.id, open.id));
      expect(d).toMatchObject({
        status: 'rejected',
        rejectionReason: 'compliance',
        reviewNote: 'system: unsubscribed',
      });
      const sup = await acts(a.lead.id, 'suppressed');
      expect(sup).toHaveLength(1);
      expect(sup[0]!.payload).toMatchObject({ reason: 'unsubscribed' });
      expect(jobsOn('classify-reply')).toHaveLength(0);
      expect(await inMessages()).toHaveLength(1);
    },
  );

  it('an unsubscribe from an address with no lead still adds the suppression row', async () => {
    const addr = `nobody-${uniq()}@elsewhere.example`;
    await once(m.mailboxId, [inbound({ from: addr, to: [unsubAddress], subject: 'unsubscribe' })]);
    expect((await suppressed(addr)).map((s) => s.reason)).toEqual(['unsubscribed']);
    expect(await inMessages()).toHaveLength(0);
    expect(deps.enqueued).toHaveLength(0);
  });

  it('an in-thread unsubscribe from another address also suppresses the contact we mailed', async () => {
    const a = await contacted(m);
    const personal = `personal-${uniq()}@gmail.example`;
    await once(m.mailboxId, [
      inbound({ from: personal, subject: 'unsubscribe', inReplyTo: a.out.rfcMessageId }),
    ]);
    expect((await suppressed(personal)).map((s) => s.reason)).toEqual(['unsubscribed']);
    expect((await suppressed(a.contact.email)).map((s) => s.reason)).toEqual(['unsubscribed']);
    expect((await contactRow(a.contact.id)).status).toBe('unsubscribed');
    expect((await leadRow(a.lead.id)).stage).toBe('lost');
    expect(await acts(a.lead.id, 'suppressed')).toHaveLength(1);
    // Never a whole domain.
    expect(await suppressed(`other@${a.company.domain}`)).toHaveLength(0);
    expect(jobsOn('classify-reply')).toHaveLength(0);
  });

  it('never suppresses one of our own mailbox addresses', async () => {
    const own = `outreach-${m.mailboxId}@example.com`;
    const before = (await suppressed(own)).length;
    await once(m.mailboxId, [inbound({ from: own, to: [unsubAddress], subject: 'unsubscribe' })]);
    expect(await suppressed(own)).toHaveLength(before);
  });
});

describe.each(MARKETS)('bounces ($preset)', (m) => {
  const dsn = (recipient: string, status: string) =>
    inbound({
      from: 'mailer-daemon@mx.example',
      subject: 'Delivery Status Notification (Failure)',
      text: 'Delivery to the following recipient failed permanently.',
      contentType: 'multipart/report; report-type=delivery-status',
      deliveryStatus: {
        action: status.startsWith('5') ? 'failed' : 'delayed',
        status,
        finalRecipient: recipient,
      },
    });

  it('a hard bounce suppresses the contact, rescoring and retrying another contact', async () => {
    const a = await contacted(m, { extraContact: true });
    await once(m.mailboxId, [dsn(a.contact.email, '5.1.1')]);
    const [msg] = await inMessages();
    expect(msg).toMatchObject({
      leadId: a.lead.id,
      contactId: a.contact.id,
      isBounce: true,
      bounceType: 'hard',
    });
    expect((await suppressed(a.contact.email)).map((s) => s.reason)).toEqual(['bounced']);
    expect((await contactRow(a.contact.id)).status).toBe('bounced');
    expect((await acts(a.lead.id, 'email.bounced')).map((x) => x.payload)).toEqual([
      { messageId: msg!.id, bounceType: 'hard' },
    ]);
    expect(jobsOn('score').map((j) => j.data)).toEqual([
      { leadId: a.lead.id, trigger: 'bounce', messageId: msg!.id },
    ]);
    expect(jobsOn('draft').map((j) => j.data)).toEqual([
      { leadId: a.lead.id, kind: 'follow_up', contactId: a.other!.id, reason: 'bounce_retry' },
    ]);
    expect(jobsOn('classify-reply')).toHaveLength(0);
    expect((await leadRow(a.lead.id)).stage).toBe('contacted');
  });

  it('a retry re-queues score and draft jobs lost after the message committed', async () => {
    const a = await contacted(m, { extraContact: true });
    const e = dsn(a.contact.email, '5.1.1');
    const poller = new ScriptedPoller(m.mailboxId, [[e], [e]]);
    const real = deps.enqueue;
    deps.enqueue = async () => {
      throw new Error('redis down');
    };
    await expect(run(m.mailboxId, poller)).rejects.toThrow();
    expect(await cursorOf(m.mailboxId)).toBeNull();
    expect(deps.enqueued).toHaveLength(0);
    deps.enqueue = real;
    await run(m.mailboxId, poller);
    const rows = await inMessages();
    expect(rows).toHaveLength(1);
    expect(jobsOn('score').map((j) => j.data)).toEqual([
      { leadId: a.lead.id, trigger: 'bounce', messageId: rows[0]!.id },
    ]);
    expect(jobsOn('draft').map((j) => j.data)).toEqual([
      { leadId: a.lead.id, kind: 'follow_up', contactId: a.other!.id, reason: 'bounce_retry' },
    ]);
    expect(jobsOn('score')[0]!.opts?.jobId).toBe(`score.bounce.${rows[0]!.id}`);
    expect(await acts(a.lead.id, 'email.bounced')).toHaveLength(1);
    expect(await suppressed(a.contact.email)).toHaveLength(1);
    expect(await cursorOf(m.mailboxId)).toBe('c2');
  });

  it('no retry draft without another eligible contact', async () => {
    const a = await contacted(m);
    await once(m.mailboxId, [dsn(a.contact.email, '5.1.1')]);
    expect(jobsOn('score')).toHaveLength(1);
    expect(jobsOn('draft')).toHaveLength(0);
  });

  it('a soft bounce only records the message', async () => {
    const a = await contacted(m, { extraContact: true });
    await once(m.mailboxId, [dsn(a.contact.email, '4.2.2')]);
    const [msg] = await inMessages();
    expect(msg).toMatchObject({ isBounce: true, bounceType: 'soft' });
    expect(await suppressed(a.contact.email)).toHaveLength(0);
    expect((await contactRow(a.contact.id)).status).toBe('active');
    expect(jobsOn('score')).toHaveLength(0);
    expect(jobsOn('draft')).toHaveLength(0);
  });

  it('a DSN for an address we never mailed suppresses nothing and stores nothing', async () => {
    await contacted(m);
    const addr = `unknown-${uniq()}@elsewhere.example`;
    await once(m.mailboxId, [dsn(addr, '5.1.1')]);
    expect(await suppressed(addr)).toHaveLength(0);
    expect(await inMessages()).toHaveLength(0);
  });

  it('a text-only bounce suppresses the contact we mailed, not the first address in the text', async () => {
    const a = await contacted(m);
    const own = `outreach-${m.mailboxId}@example.com`;
    const before = (await suppressed(own)).length;
    await once(m.mailboxId, [
      inbound({
        from: 'MAILER-DAEMON@mx.example',
        subject: 'Undelivered Mail Returned to Sender',
        text: `This is the mail system at host mx.example.\nYour message from <${own}> could not be delivered.\n<${a.contact.email}>: host said: 550 5.1.1 user unknown`,
      }),
    ]);
    expect(await suppressed(own)).toHaveLength(before);
    expect((await suppressed(a.contact.email)).map((s) => s.reason)).toEqual(['bounced']);
    expect((await contactRow(a.contact.id)).status).toBe('bounced');
  });

  it('a text-only bounce with no permanent status code is treated as soft', async () => {
    const a = await contacted(m);
    await once(m.mailboxId, [
      inbound({
        from: 'postmaster@mx.example',
        subject: 'Delivery delayed',
        text: `Delivery to <${a.contact.email}> is delayed. We will keep trying.`,
      }),
    ]);
    const [msg] = await inMessages();
    expect(msg).toMatchObject({ isBounce: true, bounceType: 'soft' });
    expect(await suppressed(a.contact.email)).toHaveLength(0);
  });
});

describe.each(MARKETS)('auto-replies and complaints ($preset)', (m) => {
  it('an auto-reply is recorded without classification or stage change', async () => {
    const a = await contacted(m);
    await once(m.mailboxId, [
      inbound({
        from: a.contact.email,
        inReplyTo: a.out.rfcMessageId,
        subject: 'Out of office',
        text: 'I am away until Monday.',
        headers: { 'auto-submitted': 'auto-replied' },
      }),
    ]);
    const [msg] = await inMessages();
    expect(msg).toMatchObject({ isAutoReply: true, leadId: a.lead.id });
    expect((await acts(a.lead.id, 'email.auto_reply')).map((x) => x.payload)).toEqual([
      { messageId: msg!.id },
    ]);
    expect(deps.enqueued).toHaveLength(0);
    expect((await leadRow(a.lead.id)).stage).toBe('contacted');
  });

  it('a complaint suppresses the contact, marks it do-not-contact and loses the lead', async () => {
    const a = await contacted(m);
    await once(m.mailboxId, [
      inbound({
        from: 'fbl@isp.example',
        inReplyTo: a.out.rfcMessageId,
        subject: 'Complaint about message',
        text: 'This is an abuse report.',
        contentType: 'multipart/report; report-type=feedback-report',
        feedbackReport: true,
      }),
    ]);
    const [msg] = await inMessages();
    expect(msg).toMatchObject({ isComplaint: true, leadId: a.lead.id, contactId: a.contact.id });
    expect((await suppressed(a.contact.email)).map((s) => s.reason)).toEqual(['complaint']);
    expect(await suppressed('fbl@isp.example')).toHaveLength(0);
    expect((await contactRow(a.contact.id)).status).toBe('do_not_contact');
    const l = await leadRow(a.lead.id);
    expect(l.stage).toBe('lost');
    expect(jobsOn('classify-reply')).toHaveLength(0);
  });

  it('a complaint naming no contact we mailed suppresses nothing', async () => {
    await contacted(m);
    await once(m.mailboxId, [
      inbound({
        from: `fbl-${uniq()}@isp.example`,
        text: 'Abuse report for <someone@elsewhere.example>',
        feedbackReport: true,
      }),
    ]);
    expect(await inMessages()).toHaveLength(0);
    expect(await suppressed('someone@elsewhere.example')).toHaveLength(0);
  });
});

describe.each(MARKETS)('failures ($preset)', (m) => {
  it('an error on message 2 of 3 keeps message 1, does not save the cursor, and the next poll finishes', async () => {
    const leads = [await contacted(m), await contacted(m), await contacted(m)];
    const good = leads.map((a) =>
      inbound({ from: a.contact.email, inReplyTo: a.out.rfcMessageId }),
    );
    // A malformed message 2 (references is not an array) makes processing throw.
    const broken = { ...good[1]!, references: null as unknown as string[] };
    const poller = new ScriptedPoller(m.mailboxId, [
      [good[0]!, broken, good[2]!],
      [good[0]!, good[1]!, good[2]!],
    ]);
    await expect(run(m.mailboxId, poller)).rejects.toThrow(good[1]!.providerMsgId);
    expect((await inMessages()).map((r) => r.leadId)).toEqual([leads[0]!.lead.id]);
    expect(await cursorOf(m.mailboxId)).toBeNull();

    await run(m.mailboxId, poller);
    expect(poller.cursors).toEqual([null, null]);
    const rows = await inMessages();
    expect(rows.map((r) => r.leadId).sort()).toEqual(leads.map((a) => a.lead.id).sort());
    expect(jobsOn('classify-reply')).toHaveLength(3);
    expect(await cursorOf(m.mailboxId)).toBe('c2');
  });

  it('a lost classify job is queued again when the message is delivered again', async () => {
    const a = await contacted(m);
    const e = inbound({ from: a.contact.email, inReplyTo: a.out.rfcMessageId });
    const poller = new ScriptedPoller(m.mailboxId, [[e], [e]]);
    const real = deps.enqueue;
    deps.enqueue = async () => {
      throw new Error('redis down');
    };
    await expect(run(m.mailboxId, poller)).rejects.toThrow();
    expect(await cursorOf(m.mailboxId)).toBeNull();
    deps.enqueue = real;
    await run(m.mailboxId, poller);
    const rows = await inMessages();
    expect(rows).toHaveLength(1);
    expect(jobsOn('classify-reply').map((j) => j.data)).toEqual([{ messageId: rows[0]!.id }]);
    expect(await acts(a.lead.id, 'stage.changed')).toHaveLength(1);
  });
});
