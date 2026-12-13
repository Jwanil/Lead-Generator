import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approvalHash, renderFooter } from '@leadgen/core/compliance';
import { fnv1a32 } from '@leadgen/core/experiments';
import type { OutboundEmail, SendResult } from '@leadgen/core/mail';
import { activity, appSetting, draft, lead, mailbox, message } from '@leadgen/db';
import { loadPolicy } from '@leadgen/db/repo/compliance';
import { addSuppression } from '@leadgen/db/repo/suppression';
import {
  TEST_COMPANY_DETAILS,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
  reviewPolicies,
  type Preset,
} from '@leadgen/db/testing';
import {
  FakeMailer,
  MailerError,
  type FakeOutboxFile,
  type Mailer,
} from '@leadgen/integrations/mail';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createSendProcessor } from './send';

let deps: TestWorkerDeps;

beforeEach(async () => {
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterEach(async () => {
  await deps.close();
});

/** Monday 2026-12-14 inside both windows: 11:00 IST, and 10:00 CST. */
const IN_WINDOW: Record<Preset, Date> = {
  IN: new Date('2026-12-14T05:30:00Z'),
  US: new Date('2026-12-14T16:00:00Z'),
};
const MARKETS: Preset[] = ['IN', 'US'];
const SUBJECT = 'A quick idea for your website';
const BODY = 'Hello,\n\nWe build simple booking pages.\n\nWould a short call help?';

async function scenario(
  market: Preset,
  o: {
    stage?: 'approved_to_contact' | 'contacted' | 'replied';
    reviewerRole?: 'admin' | 'reviewer' | 'sales';
    draft?: Partial<typeof draft.$inferInsert>;
  } = {},
) {
  const admin = await insertUser(deps.db, 'admin');
  await reviewPolicies(deps.db, admin.id);
  const reviewer = await insertUser(deps.db, o.reviewerRole ?? 'reviewer');
  const { company, lead: l } = await insertCompanyLead(deps.db, market, {
    campaign: true,
    lead: { stage: o.stage ?? 'approved_to_contact' },
  });
  const contact = await insertContact(deps.db, {
    companyId: company.id,
    email: `info-${randomUUID().slice(0, 8)}@${company.domain}`,
    emailSourceUrl: `https://${company.domain}/contact`,
  });
  const d = await insertDraft(deps.db, {
    leadId: l.id,
    contactId: contact.id,
    subject: SUBJECT,
    body: BODY,
    status: 'approved',
    reviewerUserId: reviewer.id,
    approvedAt: new Date('2026-12-13T05:30:00Z'),
    approvedHash: approvalHash(SUBJECT, BODY),
    ...o.draft,
  });
  return { company, lead: l, contact, draft: d };
}

async function outbox(mailboxId?: string): Promise<FakeOutboxFile[]> {
  const root = join(deps.tmpDir, 'fake-outbox');
  if (!existsSync(root)) return [];
  const files: FakeOutboxFile[] = [];
  for (const mb of await readdir(root)) {
    if (mailboxId && mb !== mailboxId) continue;
    for (const f of (await readdir(join(root, mb))).sort()) {
      files.push(JSON.parse(await readFile(join(root, mb, f), 'utf8')) as FakeOutboxFile);
    }
  }
  return files;
}

const activities = (leadId: string, type?: string) =>
  deps.db
    .select()
    .from(activity)
    .where(
      type
        ? and(eq(activity.leadId, leadId), eq(activity.type, type))
        : eq(activity.leadId, leadId),
    );

const draftRow = async (id: string) =>
  (await deps.db.select().from(draft).where(eq(draft.id, id)))[0]!;

const outMessages = (draftId: string) =>
  deps.db.select().from(message).where(eq(message.draftId, draftId));

const run = (draftId: string, attempt?: number) =>
  runJob(createSendProcessor(deps), 'draft', attempt ? { draftId, attempt } : { draftId });

/** Throws a MailerError with the given `delivered`, or a plain Error for 'plain'. */
class ThrowingMailer implements Mailer {
  readonly provider = 'fake' as const;
  calls = 0;
  messageIds: (string | undefined)[] = [];
  constructor(
    readonly mailboxId: string,
    private readonly msg: string,
    private readonly delivered: 'no' | 'unknown' | 'plain',
  ) {}
  async send(e: OutboundEmail): Promise<SendResult> {
    expect(e.mailboxId).toBe(this.mailboxId);
    this.calls++;
    this.messageIds.push(e.headers['Message-ID']);
    if (this.delivered === 'plain') throw new Error(this.msg);
    throw new MailerError(this.msg, { delivered: this.delivered });
  }
}

/**
 * Delivers to the fake outbox, then fails as an SMTP timeout after DATA would: the recipient
 * has the email but the worker cannot know it.
 */
class DeliverThenTimeoutMailer implements Mailer {
  readonly provider = 'fake' as const;
  readonly inner: FakeMailer;
  constructor(
    readonly mailboxId: string,
    outboxDir: string,
  ) {
    this.inner = new FakeMailer({ mailboxId, outboxDir });
  }
  async send(e: OutboundEmail): Promise<SendResult> {
    await this.inner.send(e);
    throw new MailerError(`SMTP send failed for mailbox ${this.mailboxId}: ETIMEDOUT`, {
      delivered: 'unknown',
    });
  }
}

/** Fails with delivered 'no' on the first call, then delivers to the fake outbox. */
class FailOnceMailer implements Mailer {
  readonly provider = 'fake' as const;
  readonly inner: FakeMailer;
  messageIds: (string | undefined)[] = [];
  constructor(
    readonly mailboxId: string,
    outboxDir: string,
  ) {
    this.inner = new FakeMailer({ mailboxId, outboxDir });
  }
  async send(e: OutboundEmail): Promise<SendResult> {
    this.messageIds.push(e.headers['Message-ID']);
    if (this.messageIds.length === 1) {
      throw new MailerError('550 relay not permitted', { delivered: 'no' });
    }
    return this.inner.send(e);
  }
}

describe.each(MARKETS)('send processor: approved first touch (%s)', (market) => {
  it('sends once through the fake mailer with footer and List-Unsubscribe, records the message, stage and activity', async () => {
    deps.now = () => IN_WINDOW[market];
    const s = await scenario(market);
    const mailboxId = market.toLowerCase();

    await run(s.draft.id);

    const files = await outbox();
    expect(files).toHaveLength(1);
    const f = files[0]!;
    expect(f.mailboxId).toBe(mailboxId);
    const policy = (await loadPolicy(deps.db, market))!;
    const footer = renderFooter(market === 'IN' ? 'footer_in_en' : 'footer_us_en', {
      companyDetails: TEST_COMPANY_DETAILS,
      privacyNoticeUrl: policy.privacyNoticeUrl,
      contactEmail: s.contact.email,
      sourceUrl: s.contact.emailSourceUrl,
    })!;
    expect(f.email.text).toBe(`${BODY}\n\n${footer}`);
    expect(f.email.text.endsWith(footer)).toBe(true);
    if (market === 'IN') expect(footer).toContain('Grievance contact: grievance@example.com');
    expect(f.email.subject).toBe(SUBJECT);
    expect(f.email.to).toBe(s.contact.email);
    expect(f.email.from).toBe(`outreach-${mailboxId}@example.com`);
    expect(f.email.headers['List-Unsubscribe']).toBe(
      `<mailto:unsubscribe-${mailboxId}@example.com?subject=unsubscribe>`,
    );
    expect(f.email.inReplyTo).toBeUndefined();

    const msgs = await outMessages(s.draft.id);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({
      direction: 'out',
      draftId: s.draft.id,
      leadId: s.lead.id,
      contactId: s.contact.id,
      mailboxId,
      providerMsgId: f.result.providerMsgId,
      rfcMessageId: f.result.rfcMessageId,
      threadId: f.result.threadId,
      toEmail: s.contact.email,
      toDomain: s.company.domain,
      fromEmail: `outreach-${mailboxId}@example.com`,
      model: 'claude-sonnet-5-5',
      provider: 'fake',
      promptVersion: 'draft.v1',
      sentAt: IN_WINDOW[market],
    });
    expect(msgs[0]!.threadId).toBeTruthy();

    expect((await draftRow(s.draft.id)).status).toBe('sent');
    const [l] = await deps.db.select().from(lead).where(eq(lead.id, s.lead.id));
    expect(l?.stage).toBe('contacted');
    const stageActs = await activities(s.lead.id, 'stage.changed');
    expect(stageActs.map((a) => (a.payload as { event: string }).event)).toEqual([
      'first_touch_sent',
    ]);
    const sent = await activities(s.lead.id, 'email.sent');
    expect(sent).toHaveLength(1);
    expect(Object.keys(sent[0]!.payload as object).sort()).toEqual(
      ['draftId', 'kind', 'mailboxId', 'messageId'].sort(),
    );
    expect(sent[0]!.payload).toEqual({
      draftId: s.draft.id,
      messageId: msgs[0]!.id,
      kind: 'first_touch',
      mailboxId,
    });
    expect(JSON.stringify(sent[0]!.payload)).not.toContain('@');
    expect(deps.enqueued).toEqual([]);
  });

  it('is idempotent: running the job twice sends one email and records one message', async () => {
    deps.now = () => IN_WINDOW[market];
    const s = await scenario(market);
    await run(s.draft.id);
    await run(s.draft.id);
    expect(await outbox()).toHaveLength(1);
    expect(await outMessages(s.draft.id)).toHaveLength(1);
    expect(await activities(s.lead.id, 'email.sent')).toHaveLength(1);
  });

  it('a draft stuck in sending with no message row is never re-sent', async () => {
    deps.now = () => IN_WINDOW[market];
    const s = await scenario(market, { draft: { status: 'sending' } });
    await run(s.draft.id);
    expect(await outbox()).toHaveLength(0);
    expect(await outMessages(s.draft.id)).toHaveLength(0);
    expect((await draftRow(s.draft.id)).status).toBe('sending');
    const blocked = await activities(s.lead.id, 'send.blocked');
    expect(blocked).toHaveLength(1);
    expect(blocked[0]!.payload).toMatchObject({ reasons: ['send_state_unknown'] });
  });

  it('a draft in sending with a message row is marked sent without sending again', async () => {
    deps.now = () => IN_WINDOW[market];
    const s = await scenario(market, { draft: { status: 'sending' } });
    await insertMessage(deps.db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      direction: 'out',
      draftId: s.draft.id,
      mailboxId: market.toLowerCase(),
    });
    await run(s.draft.id);
    expect(await outbox()).toHaveLength(0);
    expect(await outMessages(s.draft.id)).toHaveLength(1);
    expect((await draftRow(s.draft.id)).status).toBe('sent');
  });

  it('two concurrent sends cannot both pass a mailbox cap of 1', async () => {
    deps.now = () => IN_WINDOW[market];
    const mailboxId = market.toLowerCase();
    await deps.db.update(mailbox).set({ dailyNewContactCap: 1 }).where(eq(mailbox.id, mailboxId));
    const a = await scenario(market);
    const b = await scenario(market);

    await Promise.all([run(a.draft.id), run(b.draft.id)]);

    expect(await outbox()).toHaveLength(1);
    const sa = (await draftRow(a.draft.id)).status;
    const sb = (await draftRow(b.draft.id)).status;
    expect([sa, sb].sort()).toEqual(['approved', 'sent']);
    expect(await deps.db.select().from(message)).toHaveLength(1);
    const loser = sa === 'sent' ? b : a;
    const deferred = await activities(loser.lead.id, 'send.deferred');
    expect(deferred).toHaveLength(1);
    expect((deferred[0]!.payload as { reasons: string[] }).reasons).toContain('mailbox_cap');
  });
});

describe.each(MARKETS)('send processor: concurrent cap (%s)', (market) => {
  it('five concurrent first touches against a mailbox cap of 2 send exactly 2', async () => {
    deps.now = () => IN_WINDOW[market];
    await deps.db
      .update(mailbox)
      .set({ dailyNewContactCap: 2 })
      .where(eq(mailbox.id, market.toLowerCase()));
    const all = [];
    for (let i = 0; i < 5; i++) all.push(await scenario(market));
    await Promise.all(all.map((s) => run(s.draft.id)));
    expect(await outbox()).toHaveLength(2);
    expect(await deps.db.select().from(message)).toHaveLength(2);
    const statuses = await Promise.all(all.map(async (s) => (await draftRow(s.draft.id)).status));
    expect(statuses.filter((x) => x === 'sent')).toHaveLength(2);
    expect(statuses.filter((x) => x === 'approved')).toHaveLength(3);
  });
});

describe('send processor: deferral', () => {
  it('US lead outside the window: no send, re-enqueued for 09:00 CST, activity send.deferred', async () => {
    const s = await scenario('US');
    await run(s.draft.id);
    expect(await outbox()).toHaveLength(0);
    const retryAt = new Date('2026-12-14T15:00:00Z');
    expect(deps.enqueued).toEqual([
      {
        queue: 'send',
        name: 'draft',
        data: { draftId: s.draft.id },
        opts: {
          jobId: `send.${s.draft.id}.at${retryAt.getTime()}`,
          delay: retryAt.getTime() - deps.now().getTime(),
        },
      },
    ]);
    const deferred = await activities(s.lead.id, 'send.deferred');
    expect(deferred).toHaveLength(1);
    expect(deferred[0]!.payload).toMatchObject({
      reasons: ['outside_window'],
      retryAt: retryAt.toISOString(),
    });
    expect((await draftRow(s.draft.id)).status).toBe('approved');
  });

  it('adds fnv1a32(draftId) % (SEND_JITTER_MAX_MS + 1) of jitter', async () => {
    deps.config = { ...deps.config, sendJitterMaxMs: 900_000 };
    const s = await scenario('US');
    await run(s.draft.id);
    const jitter = fnv1a32(s.draft.id) % 900_001;
    const at = new Date('2026-12-14T15:00:00Z').getTime() + jitter;
    expect(deps.enqueued).toHaveLength(1);
    expect(deps.enqueued[0]!.opts).toEqual({
      jobId: `send.${s.draft.id}.at${at}`,
      delay: at - deps.now().getTime(),
    });
  });

  it('IN lead at 23:30 IST is deferred to 10:00 IST', async () => {
    deps.now = () => new Date('2026-12-14T18:00:00Z');
    const s = await scenario('IN');
    await run(s.draft.id);
    expect(await outbox()).toHaveLength(0);
    const retryAt = new Date('2026-12-15T04:30:00Z');
    expect(deps.enqueued[0]!.opts).toEqual({
      jobId: `send.${s.draft.id}.at${retryAt.getTime()}`,
      delay: retryAt.getTime() - deps.now().getTime(),
    });
  });
});

describe.each(MARKETS)('send processor: blocked (%s)', (market) => {
  const expectBlocked = async (
    s: Awaited<ReturnType<typeof scenario>>,
    reason: string,
    status: string,
  ) => {
    expect(await outbox()).toHaveLength(0);
    expect(await outMessages(s.draft.id)).toHaveLength(0);
    expect(deps.enqueued).toEqual([]);
    const blocked = await activities(s.lead.id, 'send.blocked');
    expect(blocked).toHaveLength(1);
    expect((blocked[0]!.payload as { reasons: string[] }).reasons).toContain(reason);
    expect((await draftRow(s.draft.id)).status).toBe(status);
    const [l] = await deps.db.select().from(lead).where(eq(lead.id, s.lead.id));
    expect(l?.stage).toBe('approved_to_contact');
  };

  beforeEach(() => {
    deps.now = () => IN_WINDOW[market];
  });

  it('not approved', async () => {
    const s = await scenario(market, { draft: { status: 'pending_approval' } });
    await run(s.draft.id);
    await expectBlocked(s, 'not_approved', 'pending_approval');
  });

  it('edited after approval', async () => {
    const s = await scenario(market);
    await deps.db
      .update(draft)
      .set({ body: `${BODY}\n\nP.S. one more thing.` })
      .where(eq(draft.id, s.draft.id));
    await run(s.draft.id);
    await expectBlocked(s, 'approval_stale', 'approved');
  });

  it('suppressed after approval', async () => {
    const s = await scenario(market);
    await addSuppression(deps.db, { email: s.contact.email, reason: 'unsubscribed' });
    await run(s.draft.id);
    await expectBlocked(s, 'email_suppressed', 'approved');
  });

  it('kill switch engaged', async () => {
    const s = await scenario(market);
    await deps.db
      .update(appSetting)
      .set({ value: { engaged: true } })
      .where(eq(appSetting.key, 'kill_switch'));
    await run(s.draft.id);
    await expectBlocked(s, 'kill_switch', 'approved');
  });

  it('approved by a sales user', async () => {
    const s = await scenario(market, { reviewerRole: 'sales' });
    await run(s.draft.id);
    await expectBlocked(s, 'reviewer_role', 'approved');
  });

  it('a missing draft sends nothing', async () => {
    await run(randomUUID());
    expect(await outbox()).toHaveLength(0);
  });
});

describe.each(MARKETS)('send processor: mailer failure (%s)', (market) => {
  it('delivered "no": puts the draft back to approved and re-enqueues r1 five minutes later; logs without the address', async () => {
    deps.now = () => IN_WINDOW[market];
    const s = await scenario(market);
    const mailboxId = market.toLowerCase();
    const failing = new ThrowingMailer(
      mailboxId,
      `550 mailbox unavailable: ${s.contact.email}`,
      'no',
    );
    deps.integrations = { ...deps.integrations, mailers: new Map([[mailboxId, failing]]) };
    const lines: string[] = [];
    deps.logger = pino(
      { level: 'info' },
      new Writable({
        write(chunk, _enc, cb) {
          lines.push(String(chunk));
          cb();
        },
      }),
    );

    await run(s.draft.id);

    expect(failing.calls).toBe(1);
    expect((await draftRow(s.draft.id)).status).toBe('approved');
    expect(await outMessages(s.draft.id)).toHaveLength(0);
    expect(deps.enqueued).toEqual([
      {
        queue: 'send',
        name: 'draft',
        data: { draftId: s.draft.id, attempt: 1 },
        opts: { jobId: `send.${s.draft.id}.r1`, delay: 300_000 },
      },
    ]);
    const log = lines.join('');
    expect(log).toContain('550 mailbox unavailable');
    expect(log).not.toContain(s.contact.email);
    expect(log).not.toContain(BODY.slice(0, 20));
  });

  it('delivered "no": gives up at attempt 3 with send.blocked mailer_error', async () => {
    deps.now = () => IN_WINDOW[market];
    const s = await scenario(market);
    const mailboxId = market.toLowerCase();
    const failing = new ThrowingMailer(mailboxId, '451 try again later', 'no');
    deps.integrations = { ...deps.integrations, mailers: new Map([[mailboxId, failing]]) };

    await run(s.draft.id, 2);
    expect(deps.enqueued.map((j) => j.opts?.jobId)).toEqual([`send.${s.draft.id}.r3`]);
    expect(deps.enqueued[0]!.data).toEqual({ draftId: s.draft.id, attempt: 3 });

    await run(s.draft.id, 3);
    expect(failing.calls).toBe(2);
    expect(deps.enqueued).toHaveLength(1);
    expect((await draftRow(s.draft.id)).status).toBe('approved');
    const blocked = await activities(s.lead.id, 'send.blocked');
    expect(blocked).toHaveLength(1);
    expect(blocked[0]!.payload).toMatchObject({ reasons: ['mailer_error'] });
  });
});

describe.each(MARKETS)('send processor: ambiguous mailer failure (%s)', (market) => {
  const captureLog = () => {
    const lines: string[] = [];
    deps.logger = pino(
      { level: 'info' },
      new Writable({
        write(chunk, _enc, cb) {
          lines.push(String(chunk));
          cb();
        },
      }),
    );
    return lines;
  };

  it.each(['unknown', 'plain'] as const)(
    'delivered %s: no retry; the draft stays in sending with send_state_unknown',
    async (delivered) => {
      deps.now = () => IN_WINDOW[market];
      const s = await scenario(market);
      const mailboxId = market.toLowerCase();
      const failing = new ThrowingMailer(
        mailboxId,
        `timeout after DATA for ${s.contact.email}`,
        delivered,
      );
      deps.integrations = { ...deps.integrations, mailers: new Map([[mailboxId, failing]]) };
      const lines = captureLog();

      await run(s.draft.id);

      expect(failing.calls).toBe(1);
      expect(deps.enqueued).toEqual([]);
      expect((await draftRow(s.draft.id)).status).toBe('sending');
      expect(await outMessages(s.draft.id)).toHaveLength(0);
      const blocked = await activities(s.lead.id, 'send.blocked');
      expect(blocked).toHaveLength(1);
      expect(blocked[0]!.payload).toEqual({
        draftId: s.draft.id,
        reasons: ['send_state_unknown'],
      });
      expect(await activities(s.lead.id, 'send.deferred')).toHaveLength(0);
      const [l] = await deps.db.select().from(lead).where(eq(lead.id, s.lead.id));
      expect(l?.stage).toBe('approved_to_contact');
      const log = lines.join('');
      expect(log).toContain('timeout after DATA');
      expect(log).not.toContain(s.contact.email);
      expect(log).not.toContain(BODY.slice(0, 20));

      // Any later run (a duplicate or an old retry job) sends nothing.
      await run(s.draft.id, 1);
      expect(failing.calls).toBe(1);
      expect((await draftRow(s.draft.id)).status).toBe('sending');
    },
  );

  it('delivered then timed out: the recipient receives at most one message', async () => {
    deps.now = () => IN_WINDOW[market];
    const s = await scenario(market);
    const mailboxId = market.toLowerCase();
    const m = new DeliverThenTimeoutMailer(mailboxId, join(deps.tmpDir, 'fake-outbox'));
    deps.integrations = { ...deps.integrations, mailers: new Map([[mailboxId, m]]) };

    await run(s.draft.id);
    // Whatever runs afterwards: the same job again, or retry jobs from an older attempt.
    await run(s.draft.id);
    for (const attempt of [1, 2, 3]) await run(s.draft.id, attempt);

    const files = await outbox();
    expect(files).toHaveLength(1);
    expect(files.filter((f) => f.email.to === s.contact.email)).toHaveLength(1);
    expect(m.inner.sent).toHaveLength(1);
    expect(deps.enqueued).toEqual([]);
    expect((await draftRow(s.draft.id)).status).toBe('sending');
  });

  it('a retry after a delivered "no" failure keeps the same Message-ID', async () => {
    deps.now = () => IN_WINDOW[market];
    const s = await scenario(market);
    const mailboxId = market.toLowerCase();
    const m = new FailOnceMailer(mailboxId, join(deps.tmpDir, 'fake-outbox'));
    deps.integrations = { ...deps.integrations, mailers: new Map([[mailboxId, m]]) };

    await run(s.draft.id);
    expect(deps.enqueued.map((j) => j.opts?.jobId)).toEqual([`send.${s.draft.id}.r1`]);
    await run(s.draft.id, 1);

    const files = await outbox();
    expect(files).toHaveLength(1);
    const expected = `<${s.draft.id}@example.com>`;
    expect(m.messageIds).toEqual([expected, expected]);
    expect(files[0]!.result.rfcMessageId).toBe(expected);
    const [msg] = await outMessages(s.draft.id);
    expect(msg?.rfcMessageId).toBe(expected);
    expect((await draftRow(s.draft.id)).status).toBe('sent');
  });
});

describe.each(MARKETS)('send processor: threading (%s)', (market) => {
  it('a reply threads on the inbound message', async () => {
    deps.now = () => IN_WINDOW[market];
    const mailboxId = market.toLowerCase();
    const s = await scenario(market, { stage: 'replied' });
    await deps.db.update(draft).set({ status: 'sent' }).where(eq(draft.id, s.draft.id));
    const first = await insertMessage(deps.db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      direction: 'out',
      draftId: s.draft.id,
      mailboxId,
      sentAt: new Date('2026-12-10T05:30:00Z'),
    });
    const inbound = await insertMessage(deps.db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      direction: 'in',
      mailboxId,
      threadId: first.threadId,
      inReplyTo: first.rfcMessageId,
      references: [first.rfcMessageId!],
    });
    const reviewer = await insertUser(deps.db, 'reviewer');
    const subject = `Re: ${SUBJECT}`;
    const body = 'Thanks for your reply.\n\nHere are two times that suit us.';
    const reply = await insertDraft(deps.db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      kind: 'reply',
      subject,
      body,
      status: 'approved',
      reviewerUserId: reviewer.id,
      approvedAt: new Date('2026-12-13T05:30:00Z'),
      approvedHash: approvalHash(subject, body),
      inReplyToMessageId: inbound.id,
    });

    await run(reply.id);

    const files = await outbox();
    expect(files).toHaveLength(1);
    expect(files[0]!.email).toMatchObject({
      subject,
      inReplyTo: inbound.rfcMessageId,
      references: [first.rfcMessageId, inbound.rfcMessageId],
      threadId: first.threadId,
    });
    const [m] = await outMessages(reply.id);
    expect(m).toMatchObject({
      inReplyTo: inbound.rfcMessageId,
      references: [first.rfcMessageId, inbound.rfcMessageId],
      threadId: first.threadId,
    });
    expect((await draftRow(reply.id)).status).toBe('sent');
    const [l] = await deps.db.select().from(lead).where(eq(lead.id, s.lead.id));
    expect(l?.stage).toBe('replied');
  });

  it('a follow-up threads on the first touch', async () => {
    deps.now = () => IN_WINDOW[market];
    const mailboxId = market.toLowerCase();
    const s = await scenario(market, { stage: 'contacted' });
    await deps.db.update(draft).set({ status: 'sent' }).where(eq(draft.id, s.draft.id));
    const first = await insertMessage(deps.db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      direction: 'out',
      draftId: s.draft.id,
      mailboxId,
      toEmail: s.contact.email,
      toDomain: s.company.domain,
      sentAt: new Date('2026-12-09T05:30:00Z'),
    });
    const reviewer = await insertUser(deps.db, 'reviewer');
    const subject = 'Following up on booking pages';
    const body = 'Hello again,\n\nJust checking whether a short call would help.';
    const followUp = await insertDraft(deps.db, {
      leadId: s.lead.id,
      contactId: s.contact.id,
      kind: 'follow_up',
      followUpNumber: 1,
      subject,
      body,
      status: 'approved',
      reviewerUserId: reviewer.id,
      approvedAt: new Date('2026-12-13T05:30:00Z'),
      approvedHash: approvalHash(subject, body),
    });

    await run(followUp.id);

    const files = await outbox();
    expect(files).toHaveLength(1);
    expect(files[0]!.email).toMatchObject({
      subject,
      inReplyTo: first.rfcMessageId,
      references: [first.rfcMessageId],
      threadId: first.threadId,
    });
    expect((await draftRow(followUp.id)).status).toBe('sent');
    const [l] = await deps.db.select().from(lead).where(eq(lead.id, s.lead.id));
    expect(l?.stage).toBe('contacted');
    const sent = await activities(s.lead.id, 'email.sent');
    expect(sent[0]!.payload).toMatchObject({ kind: 'follow_up' });
  });
});
