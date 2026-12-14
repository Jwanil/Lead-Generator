import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { approvalHash } from '@leadgen/core/compliance';
import type { DraftKind, LeadStage } from '@leadgen/core/domain';
import {
  activity,
  appSetting,
  audit,
  draft as draftTable,
  lead as leadTable,
  message as messageTable,
  needSignal,
} from '../schema';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
  reviewPolicies,
  TEST_COMPANY_DETAILS,
  type Preset,
} from '../testing';
import {
  ApprovalError,
  approveDraft,
  draftStageReview,
  editDraft,
  getApprovalItem,
  listApprovals,
  rejectDraft,
  resolveStuckSend,
  stuckSends,
} from './approvals';
import { addSuppression } from './suppression';

const { db, pool } = createTestDb();

beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

const MARKETS: Preset[] = ['IN', 'US'];
const NOW = new Date('2026-12-14T06:00:00Z');
const MEETING = 'https://calendar.example/book';
const messageIdFor = (key: string, from: string) =>
  `<${key}@${from.slice(from.lastIndexOf('@') + 1)}>`;

async function scenario(
  market: Preset,
  o: {
    stage?: LeadStage;
    kind?: DraftKind;
    followUpNumber?: number | null;
    status?: 'pending_approval' | 'approved' | 'sending' | 'sent' | 'rejected';
    subject?: string;
    body?: string;
    createdAt?: Date;
    reviewPolicies?: boolean;
    email?: string;
  } = {},
) {
  const admin = await insertUser(db, 'admin');
  const reviewer = await insertUser(db, 'reviewer');
  if (o.reviewPolicies !== false) await reviewPolicies(db, admin.id, { allDays: true });
  const { company, lead } = await insertCompanyLead(db, market, {
    campaign: true,
    lead: { stage: o.stage ?? 'new', grade: 'B' },
  });
  const contact = await insertContact(db, {
    companyId: company.id,
    email: o.email ?? `info-${randomUUID().slice(0, 8)}@${company.domain}`,
    emailSourceUrl: `https://${company.domain}/contact`,
  });
  const evidenceText =
    market === 'IN' ? 'No online booking on the clinic website' : 'No booking page on the site';
  await db.insert(needSignal).values({
    leadId: lead.id,
    service: 'booking',
    evidence: evidenceText,
    confidence: 0.8,
    source: 'rule',
    ruleKey: 'no_booking',
  });
  const d = await insertDraft(db, {
    leadId: lead.id,
    contactId: contact.id,
    kind: o.kind ?? 'first_touch',
    followUpNumber: o.followUpNumber ?? null,
    status: o.status ?? 'pending_approval',
    evidence: { facts: [{ id: 'F1', text: evidenceText }], offer: 'booking' },
    ...(o.subject !== undefined ? { subject: o.subject } : {}),
    ...(o.body !== undefined ? { body: o.body } : {}),
    ...(o.createdAt ? { createdAt: o.createdAt } : {}),
  });
  return { admin, reviewer, company, lead, contact, draft: d, evidenceText };
}

const approveArgs = (draftId: string, userId: string) => ({
  draftId,
  userId,
  now: NOW,
  companyDetails: TEST_COMPANY_DETAILS,
  meetingLinkUrl: MEETING,
});

async function activities(leadId: string) {
  return db
    .select()
    .from(activity)
    .where(eq(activity.leadId, leadId))
    .orderBy(asc(activity.at), asc(activity.id));
}

async function errorOf(p: Promise<unknown>): Promise<ApprovalError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ApprovalError) return err;
    throw err;
  }
  throw new Error('expected an ApprovalError');
}

describe('listApprovals', () => {
  it('lists pending drafts oldest first with evidence, filtered by kind and country', async () => {
    const inS = await scenario('IN', { createdAt: new Date('2026-12-10T00:00:00Z') });
    const usS = await scenario('US', {
      stage: 'contacted',
      kind: 'follow_up',
      followUpNumber: 1,
      createdAt: new Date('2026-12-09T00:00:00Z'),
    });
    await scenario('US', { status: 'approved' });

    const all = await listApprovals(db, {});
    expect(all.map((a) => a.draftId)).toEqual([usS.draft.id, inS.draft.id]);
    const first = all[1]!;
    expect(first).toMatchObject({
      leadId: inS.lead.id,
      kind: 'first_touch',
      followUpNumber: null,
      status: 'pending_approval',
      country: 'IN',
      companyLabel: inS.company.name,
      contactEmail: inS.contact.email,
      grade: 'B',
      originalSubject: inS.draft.subject,
      promptVersion: 'draft.v1',
      model: 'claude-sonnet-5-5',
      replyingTo: null,
    });
    expect(first.evidence?.facts).toEqual([{ id: 'F1', text: inS.evidenceText }]);
    expect(first.evidence?.needs).toMatchObject([{ service: 'booking', source: 'rule' }]);

    expect((await listApprovals(db, { kind: 'follow_up' })).map((a) => a.draftId)).toEqual([
      usS.draft.id,
    ]);
    expect((await listApprovals(db, { country: 'IN' })).map((a) => a.draftId)).toEqual([
      inS.draft.id,
    ]);
  });

  it.each(MARKETS)('shows the message a %s reply draft answers', async (market) => {
    const s = await scenario(market, { stage: 'replied', kind: 'reply' });
    const inbound = await insertMessage(db, {
      leadId: s.lead.id,
      direction: 'in',
      bodyText: 'Sounds interesting, what would a new site cost?',
      receivedAt: new Date('2026-12-12T10:00:00Z'),
    });
    await db
      .update(draftTable)
      .set({ inReplyToMessageId: inbound.id })
      .where(eq(draftTable.id, s.draft.id));
    await db.insert(audit).values({
      companyId: s.company.id,
      url: s.company.websiteUrl!,
      screenshotKey: `screenshots/${s.company.id}/20261212.png`,
    });
    const item = await getApprovalItem(db, s.draft.id);
    expect(item?.replyingTo).toEqual({
      text: 'Sounds interesting, what would a new site cost?',
      at: new Date('2026-12-12T10:00:00Z'),
    });
    expect(item?.screenshotKey).toBe(`screenshots/${s.company.id}/20261212.png`);
  });
});

describe('approveDraft', () => {
  it('IN first touch: qualifies a new lead, approves with the hash and moves the stage', async () => {
    const s = await scenario('IN');
    const r = await approveDraft(db, approveArgs(s.draft.id, s.reviewer.id));
    expect(r).toEqual({ leadId: s.lead.id, kind: 'first_touch' });

    const [d] = await db.select().from(draftTable).where(eq(draftTable.id, s.draft.id));
    expect(d).toMatchObject({
      status: 'approved',
      reviewerUserId: s.reviewer.id,
      approvedAt: NOW,
      approvedHash: approvalHash(s.draft.subject, s.draft.body),
    });
    const [l] = await db.select().from(leadTable).where(eq(leadTable.id, s.lead.id));
    expect(l!.stage).toBe('approved_to_contact');
    // One transaction: every row has the same `at`, so compare without order.
    const acts = await activities(s.lead.id);
    expect(
      acts.map((a) => `${a.type}:${(a.payload as { to?: string } | null)?.to ?? ''}`).sort(),
    ).toEqual(['draft.approved:', 'stage.changed:approved_to_contact', 'stage.changed:qualified']);
    expect(acts.find((a) => a.type === 'draft.approved')!.payload).toMatchObject({
      draftId: s.draft.id,
      kind: 'first_touch',
      userId: s.reviewer.id,
    });
  });

  it('US: edit then approve hashes the edited text and keeps the original', async () => {
    const s = await scenario('US', { stage: 'qualified' });
    await editDraft(db, {
      draftId: s.draft.id,
      subject: 'Your booking page',
      body: 'Hello,\n\nYour site has no booking page. We build simple ones.\n\nWorth a chat?',
      meetingLinkUrl: MEETING,
    });
    await approveDraft(db, approveArgs(s.draft.id, s.reviewer.id));
    const [d] = await db.select().from(draftTable).where(eq(draftTable.id, s.draft.id));
    expect(d!.approvedHash).toBe(
      approvalHash(
        'Your booking page',
        'Hello,\n\nYour site has no booking page. We build simple ones.\n\nWorth a chat?',
      ),
    );
    expect(d!.originalSubject).toBe(s.draft.subject);
    expect(d!.originalBody).toBe(s.draft.body);
  });

  it.each(MARKETS)('%s: refuses text with validateDraft problems', async (market) => {
    const s = await scenario(market, {
      subject: 'Re: your website',
      body: 'Hello {{first_name}},\n\nReply unsubscribe to stop.',
    });
    const e = await errorOf(approveDraft(db, approveArgs(s.draft.id, s.reviewer.id)));
    expect(e.code).toBe('invalid');
    expect(e.problems).toEqual(
      expect.arrayContaining(['contains_footer', 'placeholder_left', 'deceptive_subject']),
    );
    const [d] = await db.select().from(draftTable).where(eq(draftTable.id, s.draft.id));
    expect(d!.status).toBe('pending_approval');
  });

  it.each(MARKETS)('%s: refuses a draft that is not pending approval', async (market) => {
    const s = await scenario(market, { status: 'rejected' });
    const e = await errorOf(approveDraft(db, approveArgs(s.draft.id, s.reviewer.id)));
    expect(e.code).toBe('conflict');
  });

  it.each(MARKETS)(
    '%s: the draft-stage gate blocks a suppressed address and rolls the stage back',
    async (market) => {
      const email = `blocked-${randomUUID().slice(0, 8)}@suppressed.example`;
      const s = await scenario(market, { email });
      await addSuppression(db, { email, reason: 'unsubscribed' });
      const e = await errorOf(approveDraft(db, approveArgs(s.draft.id, s.reviewer.id)));
      expect(e.code).toBe('invalid');
      expect(e.problems).toContain('email_suppressed');
      const [l] = await db.select().from(leadTable).where(eq(leadTable.id, s.lead.id));
      expect(l!.stage).toBe('new');
    },
  );

  it('an engaged kill switch does not stop an approval (the send gate re-checks it)', async () => {
    const s = await scenario('US');
    await db
      .update(appSetting)
      .set({ value: { engaged: true } })
      .where(eq(appSetting.key, 'kill_switch'));
    await approveDraft(db, approveArgs(s.draft.id, s.reviewer.id));
    const [d] = await db.select().from(draftTable).where(eq(draftTable.id, s.draft.id));
    expect(d!.status).toBe('approved');
  });

  it('refuses when the IN policy has not been reviewed', async () => {
    const s = await scenario('IN', { reviewPolicies: false });
    const e = await errorOf(approveDraft(db, approveArgs(s.draft.id, s.reviewer.id)));
    expect(e.problems).toContain('policy_not_reviewed');
  });
});

describe('editDraft', () => {
  it.each(MARKETS)('%s: refuses footer text and non-pending drafts', async (market) => {
    const s = await scenario(market);
    const bad = await errorOf(
      editDraft(db, {
        draftId: s.draft.id,
        subject: 'Hi',
        body: 'Text. To unsubscribe reply stop.',
        meetingLinkUrl: MEETING,
      }),
    );
    expect(bad).toMatchObject({ code: 'invalid', problems: ['contains_footer'] });
    await approveDraft(db, approveArgs(s.draft.id, s.reviewer.id));
    const late = await errorOf(
      editDraft(db, { draftId: s.draft.id, subject: 'Hi', body: 'Hello', meetingLinkUrl: MEETING }),
    );
    expect(late.code).toBe('conflict');
  });
});

describe('draftStageReview', () => {
  it('IN: composes the final email with the grievance footer and reports gate warnings', async () => {
    const email = `warn-${randomUUID().slice(0, 8)}@suppressed.example`;
    const s = await scenario('IN', { email });
    await addSuppression(db, { email, reason: 'manual' });
    const r = await draftStageReview(db, {
      draftId: s.draft.id,
      now: NOW,
      companyDetails: TEST_COMPANY_DETAILS,
    });
    expect(r.composed?.text.startsWith(s.draft.body.trimEnd() + '\n\n')).toBe(true);
    expect(r.composed?.text).toContain('Grievance contact: grievance@example.com');
    expect(r.composed?.headers['List-Unsubscribe']).toBe(
      '<mailto:unsubscribe-in@example.com?subject=unsubscribe>',
    );
    expect(r.warnings).toEqual(['email_suppressed']);
    expect(r.to).toBe(email);
  });

  it('US: the footer carries the postal address and no grievance line', async () => {
    const s = await scenario('US');
    const r = await draftStageReview(db, {
      draftId: s.draft.id,
      now: NOW,
      companyDetails: TEST_COMPANY_DETAILS,
    });
    expect(r.composed?.text).toContain(TEST_COMPANY_DETAILS.postalAddress!);
    expect(r.composed?.text).not.toContain('Grievance');
    expect(r.warnings).toEqual([]);
  });
});

describe('rejectDraft', () => {
  it.each(MARKETS)('%s: records the reason, note and activity', async (market) => {
    const s = await scenario(market);
    await rejectDraft(db, {
      draftId: s.draft.id,
      userId: s.reviewer.id,
      reason: 'tone',
      note: 'Too pushy',
    });
    const [d] = await db.select().from(draftTable).where(eq(draftTable.id, s.draft.id));
    expect(d).toMatchObject({
      status: 'rejected',
      rejectionReason: 'tone',
      reviewNote: 'Too pushy',
      reviewerUserId: s.reviewer.id,
    });
    const acts = await activities(s.lead.id);
    expect(acts.map((a) => a.type)).toEqual(['draft.rejected']);
    expect(acts[0]!.payload).toEqual({
      draftId: s.draft.id,
      kind: 'first_touch',
      reason: 'tone',
      userId: s.reviewer.id,
    });
    const again = await errorOf(
      rejectDraft(db, { draftId: s.draft.id, userId: s.reviewer.id, reason: 'tone', note: null }),
    );
    expect(again.code).toBe('conflict');
  });
});

describe('stuck sends', () => {
  async function stuck(market: Preset, minutesAgo: number) {
    const s = await scenario(market, { stage: 'approved_to_contact', status: 'sending' });
    await db
      .update(draftTable)
      .set({
        reviewerUserId: s.reviewer.id,
        approvedAt: NOW,
        approvedHash: approvalHash(s.draft.subject, s.draft.body),
        updatedAt: new Date(NOW.getTime() - minutesAgo * 60_000),
      })
      .where(eq(draftTable.id, s.draft.id));
    return s;
  }

  it('lists drafts in sending for more than 15 minutes without a message row', async () => {
    const old = await stuck('IN', 16);
    await stuck('US', 10);
    const recorded = await stuck('US', 30);
    await insertMessage(db, {
      leadId: recorded.lead.id,
      direction: 'out',
      draftId: recorded.draft.id,
      mailboxId: 'us',
    });
    expect(await stuckSends(db, NOW)).toEqual([
      expect.objectContaining({
        draftId: old.draft.id,
        leadId: old.lead.id,
        since: new Date(NOW.getTime() - 16 * 60_000),
        kind: 'first_touch',
        country: 'IN',
        nameSource: 'places',
      }),
    ]);
  });

  it.each(MARKETS)(
    '%s mark_sent records the message with the pinned id, marks sent and moves the stage',
    async (market) => {
      const s = await stuck(market, 20);
      const r = await resolveStuckSend(db, {
        draftId: s.draft.id,
        userId: s.admin.id,
        outcome: 'mark_sent',
        now: NOW,
        companyDetails: TEST_COMPANY_DETAILS,
        messageIdFor,
      });
      expect(r).toEqual({ leadId: s.lead.id, kind: 'first_touch' });
      const [d] = await db.select().from(draftTable).where(eq(draftTable.id, s.draft.id));
      expect(d!.status).toBe('sent');
      const [m] = await db
        .select()
        .from(messageTable)
        .where(and(eq(messageTable.draftId, s.draft.id), eq(messageTable.direction, 'out')));
      const box = market.toLowerCase();
      expect(m).toMatchObject({
        mailboxId: box,
        rfcMessageId: `<${s.draft.id}@example.com>`,
        providerMsgId: null,
        toEmail: s.contact.email,
        subject: s.draft.subject,
        sentAt: new Date(NOW.getTime() - 20 * 60_000),
      });
      expect(m!.bodyText!.startsWith(s.draft.body)).toBe(true);
      const [l] = await db.select().from(leadTable).where(eq(leadTable.id, s.lead.id));
      expect(l!.stage).toBe('contacted');
      const acts = await activities(s.lead.id);
      expect(acts.map((a) => a.type).sort()).toEqual(['email.sent', 'note', 'stage.changed']);
      expect(acts.find((a) => a.type === 'note')!.payload).toMatchObject({
        text: 'Marked sent after checking the mailbox',
        draftId: s.draft.id,
        userId: s.admin.id,
      });
      expect(await stuckSends(db, NOW)).toEqual([]);
    },
  );

  it.each(MARKETS)('%s return_to_approved puts the draft back to approved', async (market) => {
    const s = await stuck(market, 20);
    await resolveStuckSend(db, {
      draftId: s.draft.id,
      userId: s.admin.id,
      outcome: 'return_to_approved',
      now: NOW,
      companyDetails: TEST_COMPANY_DETAILS,
      messageIdFor,
    });
    const [d] = await db.select().from(draftTable).where(eq(draftTable.id, s.draft.id));
    expect(d!.status).toBe('approved');
    expect(d!.approvedHash).toBe(approvalHash(s.draft.subject, s.draft.body));
    expect(await db.select().from(messageTable)).toEqual([]);
    const acts = await activities(s.lead.id);
    expect(acts.map((a) => a.type)).toEqual(['note']);
  });

  it('refuses a send that is still in flight (under 15 minutes) or not sending', async () => {
    const fresh = await stuck('US', 5);
    const args = {
      userId: fresh.admin.id,
      outcome: 'mark_sent' as const,
      now: NOW,
      companyDetails: TEST_COMPANY_DETAILS,
      messageIdFor,
    };
    expect((await errorOf(resolveStuckSend(db, { ...args, draftId: fresh.draft.id }))).code).toBe(
      'conflict',
    );
    const pending = await scenario('IN');
    expect((await errorOf(resolveStuckSend(db, { ...args, draftId: pending.draft.id }))).code).toBe(
      'conflict',
    );
  });
});
