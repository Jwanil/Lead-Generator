import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { TRPCError } from '@trpc/server';
import { FORBIDDEN_EXPORT_KEYS } from '@leadgen/core/export';
import { createTestDb, insertCompanyLead, insertContact, resetData } from '@leadgen/db/testing';
import { company, contact, countryPolicy, dataRequest, exportLog, holiday } from '@leadgen/db';
import { recordActivity } from '@leadgen/db/repo/activity';
import { loadPolicy } from '@leadgen/db/repo/compliance';
import { getKillSwitch } from '@leadgen/db/repo/settings';
import { suppressionStatus } from '@leadgen/db/repo/suppression';
import { messages } from '@/i18n/messages';
import { complianceRouter } from './compliance';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const uniq = () => Math.random().toString(36).slice(2, 10);
async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof TRPCError ? e.code : 'OTHER';
  }
}

describe('suppressions', () => {
  it('addSuppression stores the email lower-cased with reason manual', async () => {
    const { caller } = await createTestCaller({ db, role: 'reviewer' });
    const tag = uniq();
    await caller.compliance.addSuppression({ email: `Owner@${tag}.Example` });
    const list = await caller.compliance.suppressions({ q: tag, page: 1 });
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ email: `owner@${tag}.example`, reason: 'manual' });
  });

  it('is insert-only: no procedure removes or edits a suppression', () => {
    const names = Object.keys(complianceRouter._def.procedures).filter((n) => /suppress/i.test(n));
    expect(names.sort()).toEqual(['addSuppression', 'suppressions']);
  });

  it('viewer cannot add; sales cannot add; signed out is UNAUTHORIZED', async () => {
    expect(
      await code(
        (await createTestCaller({ db, role: 'viewer' })).caller.compliance.addSuppression({
          email: 'a@b.example',
        }),
      ),
    ).toBe('FORBIDDEN');
    expect(
      await code(
        (await createTestCaller({ db, role: 'sales' })).caller.compliance.addSuppression({
          email: 'a@b.example',
        }),
      ),
    ).toBe('FORBIDDEN');
    expect(
      await code(
        (await createTestCaller({ db, role: null })).caller.compliance.suppressions({ page: 1 }),
      ),
    ).toBe('UNAUTHORIZED');
  });

  it('needs an email or a domain', async () => {
    const { caller } = await createTestCaller({ db, role: 'admin' });
    expect(await code(caller.compliance.addSuppression({}))).toBe('BAD_REQUEST');
  });
});

describe('requests', () => {
  it('createRequest sets due_at to received + 30 days', async () => {
    const { caller } = await createTestCaller({ db, role: 'reviewer' });
    const before = Date.now();
    const { id } = await caller.compliance.createRequest({
      kind: 'grievance',
      email: 'X@Y.example',
      country: 'IN',
    });
    const [r] = await db.select().from(dataRequest).where(eq(dataRequest.id, id));
    expect(r!.dueAt!.getTime() - r!.receivedAt.getTime()).toBe(30 * 86_400_000);
    expect(r!.receivedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const list = await caller.compliance.requests();
    expect(list.map((x) => x.id)).toContain(id);
  });

  it('completeAccess (IN) returns a safe JSON document, logs the export and completes', async () => {
    const { caller, userId } = await createTestCaller({ db, role: 'admin' });
    const tag = uniq();
    const a = await insertCompanyLead(db, 'IN', {
      company: { domain: `${tag}.example`, nameSource: 'website' },
    });
    await insertContact(db, { companyId: a.company.id, email: `owner@${tag}.example` });
    await recordActivity(db, { leadId: a.lead.id, actor: 'system', type: 'discovered' });
    const { id } = await caller.compliance.createRequest({
      kind: 'access',
      email: `owner@${tag}.example`,
      country: 'IN',
    });
    const out = await caller.compliance.completeAccess({ id });
    const doc = JSON.parse(out.json) as Record<string, unknown>;
    expect(out.fileName).toMatch(/^leadgen-compliance-.*\.json$/);
    expect(out.json).toContain(`owner@${tag}.example`);
    expect(out.json).toContain('discovered');
    for (const k of FORBIDDEN_EXPORT_KEYS)
      expect(out.json.toLowerCase()).not.toContain(`"${k.toLowerCase()}"`);
    expect(Object.keys(doc)).toEqual(expect.arrayContaining(['leads', 'needs', 'activity']));
    const logs = await db.select().from(exportLog);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ format: 'json', page: 'compliance', userId });
    const [r] = await db.select().from(dataRequest).where(eq(dataRequest.id, id));
    expect(r!.status).toBe('completed');
    expect(r!.exportLogId).toBe(logs[0]!.id);
    expect(await code(caller.compliance.completeAccess({ id }))).toBe('BAD_REQUEST');
  });

  it('completeErasure (US) deletes, suppresses, completes and returns the manual confirmation text', async () => {
    const { caller } = await createTestCaller({ db, role: 'admin' });
    const tag = uniq();
    const a = await insertCompanyLead(db, 'US', { company: { domain: `${tag}.example` } });
    const email = `owner@${tag}.example`;
    await insertContact(db, { companyId: a.company.id, email });
    const { id } = await caller.compliance.createRequest({
      kind: 'erasure',
      email,
      domain: `${tag}.example`,
      country: 'US',
    });
    const out = await caller.compliance.completeErasure({ id });
    expect(out.contactsDeleted).toBe(1);
    expect(out.companiesDeleted).toBe(1);
    expect(out.confirmationText).toBe(messages.Compliance.erasure.confirmationTemplate);
    expect(await db.select().from(contact).where(eq(contact.email, email))).toHaveLength(0);
    expect(await db.select().from(company).where(eq(company.id, a.company.id))).toHaveLength(0);
    expect(await suppressionStatus(db, email)).toEqual({ email: true, domain: true });
    const [r] = await db.select().from(dataRequest).where(eq(dataRequest.id, id));
    expect(r!.status).toBe('completed');
    // No mail is sent by the system: nothing was enqueued.
  });

  it('completeErasure rejects an access request; reviewer cannot complete; reject works once', async () => {
    const admin = await createTestCaller({ db, role: 'admin' });
    const { id } = await admin.caller.compliance.createRequest({
      kind: 'access',
      email: `a@${uniq()}.example`,
      country: 'IN',
    });
    expect(await code(admin.caller.compliance.completeErasure({ id }))).toBe('BAD_REQUEST');
    const rev = await createTestCaller({ db, role: 'reviewer' });
    expect(await code(rev.caller.compliance.completeAccess({ id }))).toBe('FORBIDDEN');
    expect(await code(rev.caller.compliance.rejectRequest({ id, reason: 'x' }))).toBe('FORBIDDEN');
    await admin.caller.compliance.rejectRequest({ id, reason: 'Not our data' });
    const [r] = await db.select().from(dataRequest).where(eq(dataRequest.id, id));
    expect(r!.status).toBe('rejected');
    expect(r!.details).toContain('Not our data');
    expect(await code(admin.caller.compliance.rejectRequest({ id, reason: 'again' }))).toBe(
      'BAD_REQUEST',
    );
  });
});

describe('policies', () => {
  it('updatePolicy on US clears the review so the gate blocks; markReviewed sets it again', async () => {
    const { caller, userId } = await createTestCaller({ db, role: 'admin' });
    await caller.compliance.markReviewed({ country: 'US' });
    let us = (await caller.compliance.policies()).find((p) => p.country === 'US')!;
    expect(us.reviewedBy).toBe(userId);
    expect(us.reviewedAt).not.toBeNull();
    await caller.compliance.updatePolicy({ country: 'US', dailyCap: 15 });
    us = (await caller.compliance.policies()).find((p) => p.country === 'US')!;
    expect(us.reviewedAt).toBeNull();
    expect(us.dailyCap).toBe(15);
    const [row] = await db.select().from(countryPolicy).where(eq(countryPolicy.country, 'US'));
    expect(row!.reviewedAt).toBeNull();
    // The gate reads this same row and blocks an unreviewed policy.
    expect((await loadPolicy(db, 'US'))!.reviewedAt).toBeNull();
    await caller.compliance.markReviewed({ country: 'US' });
    us = (await caller.compliance.policies()).find((p) => p.country === 'US')!;
    expect(us.reviewedAt).not.toBeNull();
  });

  it('reviewer cannot update or review a policy', async () => {
    const { caller } = await createTestCaller({ db, role: 'reviewer' });
    expect(await code(caller.compliance.updatePolicy({ country: 'US', dailyCap: 5 }))).toBe(
      'FORBIDDEN',
    );
    expect(await code(caller.compliance.markReviewed({ country: 'US' }))).toBe('FORBIDDEN');
  });
});

describe('mailboxes', () => {
  it('rejects a cap of 101 and 0 with BAD_REQUEST; pausing stores the reason', async () => {
    const { caller } = await createTestCaller({ db, role: 'admin' });
    expect(await code(caller.compliance.updateMailbox({ id: 'us', dailyNewContactCap: 101 }))).toBe(
      'BAD_REQUEST',
    );
    expect(await code(caller.compliance.updateMailbox({ id: 'us', dailyNewContactCap: 0 }))).toBe(
      'BAD_REQUEST',
    );
    await caller.compliance.updateMailbox({
      id: 'us',
      dailyNewContactCap: 100,
      paused: true,
      pausedReason: 'Warm-up review',
    });
    const us = (await caller.compliance.mailboxes()).find((m) => m.id === 'us')!;
    expect([us.dailyNewContactCap, us.paused, us.pausedReason]).toEqual([
      100,
      true,
      'Warm-up review',
    ]);
  });

  it.each(['in', 'us'])('unpausing mailbox %s asks the worker for a send sweep', async (id) => {
    const { caller, enqueued } = await createTestCaller({ db, role: 'admin' });
    await caller.compliance.updateMailbox({ id, paused: true, pausedReason: 'x' });
    await caller.compliance.updateMailbox({ id, dailyNewContactCap: 20 });
    expect(enqueued).toHaveLength(0);
    await caller.compliance.updateMailbox({ id, paused: false });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      queue: 'maintenance',
      name: 'send-sweep',
      data: { trigger: 'mailbox_unpaused' },
    });
  });
});

describe('kill switch', () => {
  it('an admin engages and releases it; a reviewer is FORBIDDEN', async () => {
    const admin = await createTestCaller({ db, role: 'admin' });
    expect(await admin.caller.compliance.killSwitch()).toEqual({ engaged: false });
    await admin.caller.compliance.setKillSwitch({ engaged: true });
    expect(await admin.caller.compliance.killSwitch()).toEqual({ engaged: true });
    expect(await getKillSwitch(db)).toBe(true);
    const rev = await createTestCaller({ db, role: 'reviewer' });
    expect(await code(rev.caller.compliance.setKillSwitch({ engaged: false }))).toBe('FORBIDDEN');
    expect(await getKillSwitch(db)).toBe(true);
    await admin.caller.compliance.setKillSwitch({ engaged: false });
    expect(await getKillSwitch(db)).toBe(false);
    // Only the release asks the worker for a send sweep.
    expect(admin.enqueued.map((j) => [j.queue, j.name, j.data])).toEqual([
      ['maintenance', 'send-sweep', { trigger: 'kill_switch_off' }],
    ]);
  });
});

describe('holidays', () => {
  it('addHoliday lists with national holidays; deleteHoliday removes only table rows', async () => {
    const { caller } = await createTestCaller({ db, role: 'admin' });
    const { id } = await caller.compliance.addHoliday({
      country: 'IN',
      date: '2027-10-29',
      name: 'Diwali',
    });
    const list = await caller.compliance.holidays({ country: 'IN', year: 2027 });
    expect(list.find((h) => h.date === '2027-10-29')?.name).toBe('Diwali');
    expect(list.some((h) => h.id === null)).toBe(true);
    await caller.compliance.deleteHoliday({ id });
    expect(await db.select().from(holiday)).toHaveLength(0);
    expect(
      (await caller.compliance.holidays({ country: 'IN', year: 2027 })).some((h) => h.id === null),
    ).toBe(true);
    expect(
      await code(caller.compliance.addHoliday({ country: 'IN', date: '29-10-2027', name: 'x' })),
    ).toBe('BAD_REQUEST');
  });
});
