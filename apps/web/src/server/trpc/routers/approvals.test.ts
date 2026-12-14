import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import { approvalHash } from '@leadgen/core/compliance';
import type { DraftKind, LeadStage, Role } from '@leadgen/core/domain';
import { activity, draft as draftTable, lead as leadTable } from '@leadgen/db';
import { addSuppression } from '@leadgen/db/repo/suppression';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertUser,
  resetData,
  reviewPolicies,
  TEST_COMPANY_DETAILS,
  TEST_COMPANY_ENV,
  type Preset,
} from '@leadgen/db/testing';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
afterAll(() => pool.end());
beforeEach(async () => {
  await resetData(db);
  for (const [k, v] of Object.entries(TEST_COMPANY_ENV)) vi.stubEnv(k, v);
  vi.stubEnv('MEETING_LINK_URL', 'https://calendar.example/book');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const MARKETS: Preset[] = ['IN', 'US'];

async function scenario(
  market: Preset,
  o: {
    stage?: LeadStage;
    kind?: DraftKind;
    followUpNumber?: number | null;
    status?: 'pending_approval' | 'approved' | 'sending' | 'rejected';
    subject?: string;
    body?: string;
    email?: string;
  } = {},
) {
  const admin = await insertUser(db, 'admin');
  await reviewPolicies(db, admin.id, { allDays: true });
  const { company, lead } = await insertCompanyLead(db, market, {
    campaign: true,
    lead: { stage: o.stage ?? 'new', grade: 'A' },
  });
  const contact = await insertContact(db, {
    companyId: company.id,
    email: o.email ?? `info-${randomUUID().slice(0, 8)}@${company.domain}`,
    emailSourceUrl: `https://${company.domain}/contact`,
  });
  const d = await insertDraft(db, {
    leadId: lead.id,
    contactId: contact.id,
    kind: o.kind ?? 'first_touch',
    followUpNumber: o.followUpNumber ?? null,
    status: o.status ?? 'pending_approval',
    evidence: { facts: [{ id: 'F1', text: 'No booking page' }], offer: 'booking' },
    ...(o.subject !== undefined ? { subject: o.subject } : {}),
    ...(o.body !== undefined ? { body: o.body } : {}),
  });
  return { admin, company, lead, contact, draft: d };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (err) {
    return err instanceof TRPCError ? err.code : `OTHER ${String(err)}`;
  }
}

async function trpcError(p: Promise<unknown>): Promise<TRPCError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof TRPCError) return err;
    throw err;
  }
  throw new Error('expected a TRPCError');
}

const getDraft = async (id: string) =>
  (await db.select().from(draftTable).where(eq(draftTable.id, id)))[0]!;

describe('approvals.approve', () => {
  it('IN first touch: approves, qualifies then moves the lead, and enqueues send.<draftId>', async () => {
    const s = await scenario('IN');
    const t = await createTestCaller({ db, role: 'reviewer' });
    await t.caller.approvals.approve({ draftId: s.draft.id });

    const d = await getDraft(s.draft.id);
    expect(d.status).toBe('approved');
    expect(d.reviewerUserId).toBe(t.userId);
    expect(d.approvedAt).toBeInstanceOf(Date);
    expect(d.approvedHash).toBe(approvalHash(s.draft.subject, s.draft.body));
    const [l] = await db.select().from(leadTable).where(eq(leadTable.id, s.lead.id));
    expect(l!.stage).toBe('approved_to_contact');
    const acts = await db.select().from(activity).where(eq(activity.leadId, s.lead.id));
    const stages = acts
      .filter((a) => a.type === 'stage.changed')
      .map((a) => (a.payload as { to: string }).to)
      .sort();
    expect(stages).toEqual(['approved_to_contact', 'qualified']);
    expect(acts.filter((a) => a.type === 'draft.approved')).toHaveLength(1);
    expect(t.enqueued).toEqual([
      {
        queue: 'send',
        name: 'draft',
        data: { draftId: s.draft.id },
        opts: { jobId: `send.${s.draft.id}` },
      },
    ]);
  });

  it('US: edit then approve hashes the edited text and keeps the original', async () => {
    const s = await scenario('US');
    const t = await createTestCaller({ db, role: 'reviewer' });
    const subject = 'Your booking page';
    const body = 'Hello,\n\nYour site has no booking page. We build simple ones.\n\nWorth a chat?';
    const edited = await t.caller.approvals.edit({ draftId: s.draft.id, subject, body });
    expect(edited.warnings).toEqual([]);
    await t.caller.approvals.approve({ draftId: s.draft.id });
    const d = await getDraft(s.draft.id);
    expect(d.approvedHash).toBe(approvalHash(subject, body));
    expect(d.originalSubject).toBe(s.draft.subject);
    expect(d.originalBody).toBe(s.draft.body);
  });

  it('IN: approve with the text on screen saves and approves it in one step', async () => {
    const s = await scenario('IN');
    const t = await createTestCaller({ db, role: 'reviewer' });
    await t.caller.approvals.approve({
      draftId: s.draft.id,
      subject: 'Online booking for your clinic',
      body: s.draft.body,
    });
    const d = await getDraft(s.draft.id);
    expect(d.subject).toBe('Online booking for your clinic');
    expect(d.approvedHash).toBe(approvalHash('Online booking for your clinic', s.draft.body));
  });

  it.each(MARKETS)('%s: BAD_REQUEST lists the validateDraft problems', async (market) => {
    const s = await scenario(market, {
      subject: 'Re: your website',
      body: 'Hello {{first_name}},\n\nReply unsubscribe to stop hearing from us.',
    });
    const t = await createTestCaller({ db, role: 'reviewer' });
    const e = await trpcError(t.caller.approvals.approve({ draftId: s.draft.id }));
    expect(e.code).toBe('BAD_REQUEST');
    for (const p of ['contains_footer', 'placeholder_left', 'deceptive_subject']) {
      expect(e.message).toContain(p);
    }
    expect((await getDraft(s.draft.id)).status).toBe('pending_approval');
    expect(t.enqueued).toEqual([]);
  });

  it.each(MARKETS)('%s: CONFLICT when the draft is not pending approval', async (market) => {
    const s = await scenario(market, { status: 'approved' });
    const t = await createTestCaller({ db, role: 'reviewer' });
    expect(await code(t.caller.approvals.approve({ draftId: s.draft.id }))).toBe('CONFLICT');
  });

  it('NOT_FOUND for an unknown draft', async () => {
    const t = await createTestCaller({ db, role: 'admin' });
    expect(await code(t.caller.approvals.approve({ draftId: randomUUID() }))).toBe('NOT_FOUND');
  });
});

describe('approvals.reject', () => {
  it.each(MARKETS)('%s: records the reason, note and activity', async (market) => {
    const s = await scenario(market);
    const t = await createTestCaller({ db, role: 'reviewer' });
    await t.caller.approvals.reject({ draftId: s.draft.id, reason: 'tone', note: 'Too salesy' });
    const d = await getDraft(s.draft.id);
    expect(d).toMatchObject({
      status: 'rejected',
      rejectionReason: 'tone',
      reviewNote: 'Too salesy',
    });
    const acts = await db.select().from(activity).where(eq(activity.leadId, s.lead.id));
    expect(acts.map((a) => a.type)).toEqual(['draft.rejected']);
    expect(t.enqueued).toEqual([]);
  });
});

describe('approvals.batchApproveFollowUps', () => {
  it('approves three follow-ups (IN and US) and enqueues three sends', async () => {
    const a = await scenario('IN', { stage: 'contacted', kind: 'follow_up', followUpNumber: 1 });
    const b = await scenario('US', { stage: 'contacted', kind: 'follow_up', followUpNumber: 1 });
    const c = await scenario('US', { stage: 'contacted', kind: 'follow_up', followUpNumber: 2 });
    const ids = [a.draft.id, b.draft.id, c.draft.id];
    const t = await createTestCaller({ db, role: 'reviewer' });
    const r = await t.caller.approvals.batchApproveFollowUps({ draftIds: ids });
    expect(r.approved).toBe(3);
    for (const id of ids) expect((await getDraft(id)).status).toBe('approved');
    expect(t.enqueued.map((j) => j.opts?.jobId).sort()).toEqual(
      ids.map((id) => `send.${id}`).sort(),
    );
  });

  it('with a first touch among them: BAD_REQUEST and none approved', async () => {
    const a = await scenario('IN', { stage: 'contacted', kind: 'follow_up', followUpNumber: 1 });
    const b = await scenario('US', { stage: 'contacted', kind: 'follow_up', followUpNumber: 1 });
    const first = await scenario('US');
    const ids = [a.draft.id, b.draft.id, first.draft.id];
    const t = await createTestCaller({ db, role: 'reviewer' });
    expect(await code(t.caller.approvals.batchApproveFollowUps({ draftIds: ids }))).toBe(
      'BAD_REQUEST',
    );
    for (const id of ids) expect((await getDraft(id)).status).toBe('pending_approval');
    expect(t.enqueued).toEqual([]);
  });
});

describe('roles', () => {
  it.each<Role>(['sales', 'viewer'])(
    '%s gets FORBIDDEN on edit, approve, reject and batch approve',
    async (role) => {
      const s = await scenario('IN');
      const t = await createTestCaller({ db, role });
      const id = s.draft.id;
      expect(
        await Promise.all([
          code(t.caller.approvals.edit({ draftId: id, subject: 'Hi', body: 'Hello there' })),
          code(t.caller.approvals.approve({ draftId: id })),
          code(t.caller.approvals.reject({ draftId: id, reason: 'tone', note: null })),
          code(t.caller.approvals.batchApproveFollowUps({ draftIds: [id] })),
          code(t.caller.approvals.resolveStuckSend({ draftId: id, outcome: 'mark_sent' })),
        ]),
      ).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
      // Reads stay open to every signed-in role.
      expect(await code(t.caller.approvals.list({}))).toBe('OK');
      expect(await code(t.caller.approvals.preview({ draftId: id }))).toBe('OK');
      expect((await getDraft(id)).status).toBe('pending_approval');
    },
  );

  it('signed out: UNAUTHORIZED on list', async () => {
    const t = await createTestCaller({ db, role: null });
    expect(await code(t.caller.approvals.list({}))).toBe('UNAUTHORIZED');
  });
});

describe('approvals.list', () => {
  it('lists pending drafts with filters', async () => {
    const i = await scenario('IN');
    const u = await scenario('US', { stage: 'contacted', kind: 'follow_up', followUpNumber: 1 });
    const t = await createTestCaller({ db, role: 'viewer' });
    expect((await t.caller.approvals.list({})).map((x) => x.draftId).sort()).toEqual(
      [i.draft.id, u.draft.id].sort(),
    );
    expect((await t.caller.approvals.list({ country: 'US' })).map((x) => x.draftId)).toEqual([
      u.draft.id,
    ]);
    expect((await t.caller.approvals.list({ kind: 'first_touch' })).map((x) => x.draftId)).toEqual([
      i.draft.id,
    ]);
  });
});

describe('approvals.preview', () => {
  it('IN: the email as sent with the grievance footer, List-Unsubscribe and gate warnings', async () => {
    const email = `p-${randomUUID().slice(0, 8)}@suppressed-preview.example`;
    const s = await scenario('IN', { email });
    await addSuppression(db, { email, reason: 'manual' });
    const t = await createTestCaller({ db, role: 'viewer' });
    const p = await t.caller.approvals.preview({ draftId: s.draft.id });
    expect(p.composed?.subject).toBe(s.draft.subject);
    expect(p.composed?.text.startsWith(`${s.draft.body}\n\n--\n`)).toBe(true);
    expect(p.composed?.text).toContain(`Grievance contact: ${TEST_COMPANY_DETAILS.grievanceEmail}`);
    expect(p.composed?.text).toContain(`We found ${email} published on`);
    expect(p.composed?.headers['List-Unsubscribe']).toBe(
      '<mailto:unsubscribe-in@example.com?subject=unsubscribe>',
    );
    expect(p.warnings).toEqual(['email_suppressed']);
  });

  it('US: the footer with the postal address and no warnings', async () => {
    const s = await scenario('US');
    const t = await createTestCaller({ db, role: 'sales' });
    const p = await t.caller.approvals.preview({ draftId: s.draft.id });
    expect(p.composed?.text).toContain(
      `${TEST_COMPANY_DETAILS.legalName}, ${TEST_COMPANY_DETAILS.postalAddress}`,
    );
    expect(p.composed?.text).not.toContain('Grievance contact');
    expect(p.composed?.headers['List-Unsubscribe']).toBe(
      '<mailto:unsubscribe-us@example.com?subject=unsubscribe>',
    );
    expect(p.warnings).toEqual([]);
  });

  it('previews unsaved text when given', async () => {
    const s = await scenario('US');
    const t = await createTestCaller({ db, role: 'reviewer' });
    const p = await t.caller.approvals.preview({
      draftId: s.draft.id,
      subject: 'Fwd: hello',
      body: 'New text',
    });
    expect(p.composed?.text.startsWith('New text\n\n')).toBe(true);
    expect(p.warnings).toEqual(['deceptive_subject']);
  });
});

describe('approvals.resolveStuckSend', () => {
  async function stuck(market: Preset) {
    const s = await scenario(market, { stage: 'approved_to_contact', status: 'sending' });
    await db
      .update(draftTable)
      .set({
        approvedAt: new Date(),
        reviewerUserId: s.admin.id,
        approvedHash: approvalHash(s.draft.subject, s.draft.body),
        updatedAt: new Date(Date.now() - 20 * 60_000),
      })
      .where(eq(draftTable.id, s.draft.id));
    return s;
  }

  it.each(MARKETS)(
    '%s return_to_approved: approved again and a send.<id>.manual<ms> job',
    async (market) => {
      const s = await stuck(market);
      const t = await createTestCaller({ db, role: 'admin' });
      expect((await t.caller.approvals.stuckSends()).map((x) => x.draftId)).toEqual([s.draft.id]);
      const before = Date.now();
      await t.caller.approvals.resolveStuckSend({
        draftId: s.draft.id,
        outcome: 'return_to_approved',
      });
      expect((await getDraft(s.draft.id)).status).toBe('approved');
      expect(t.enqueued).toHaveLength(1);
      const job = t.enqueued[0]!;
      expect(job).toMatchObject({ queue: 'send', name: 'draft', data: { draftId: s.draft.id } });
      const m = /^send\.(.+)\.manual(\d+)$/.exec(job.opts!.jobId!);
      expect(m?.[1]).toBe(s.draft.id);
      expect(Number(m?.[2])).toBeGreaterThanOrEqual(before);
      expect(await t.caller.approvals.stuckSends()).toEqual([]);
    },
  );

  it.each(MARKETS)('%s mark_sent: sent, a note, and no send job', async (market) => {
    const s = await stuck(market);
    const t = await createTestCaller({ db, role: 'admin' });
    await t.caller.approvals.resolveStuckSend({ draftId: s.draft.id, outcome: 'mark_sent' });
    expect((await getDraft(s.draft.id)).status).toBe('sent');
    const acts = await db.select().from(activity).where(eq(activity.leadId, s.lead.id));
    expect(acts.find((a) => a.type === 'note')?.payload).toMatchObject({
      text: 'Marked sent after checking the mailbox',
    });
    expect(t.enqueued).toEqual([]);
  });

  it('a reviewer gets FORBIDDEN, and a draft that is not stuck is a CONFLICT', async () => {
    const s = await stuck('IN');
    const r = await createTestCaller({ db, role: 'reviewer' });
    expect(
      await code(
        r.caller.approvals.resolveStuckSend({ draftId: s.draft.id, outcome: 'mark_sent' }),
      ),
    ).toBe('FORBIDDEN');
    expect(await code(r.caller.approvals.stuckSends())).toBe('FORBIDDEN');
    const pending = await scenario('US');
    const a = await createTestCaller({ db, role: 'admin' });
    expect(
      await code(
        a.caller.approvals.resolveStuckSend({ draftId: pending.draft.id, outcome: 'mark_sent' }),
      ),
    ).toBe('CONFLICT');
  });
});
