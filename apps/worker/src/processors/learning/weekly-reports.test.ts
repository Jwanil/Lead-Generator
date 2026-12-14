import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { experiment, weeklyReport } from '@leadgen/db';
import {
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
} from '@leadgen/db/testing';
import type { Notification, Notifier } from '@leadgen/integrations/notify';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../../testing';
import { createWeeklyReportsHandler } from './weekly-reports';

let deps: TestWorkerDeps;
const sent: Notification[] = [];
const notifier: Notifier = {
  notify: async (n) => {
    sent.push(n);
  },
};
beforeEach(async () => {
  sent.length = 0;
  deps = await createTestWorkerDeps({ integrations: { notifier } });
  await resetData(deps.db);
});
afterEach(() => deps.close());

async function reject(
  preset: 'IN' | 'US',
  reason: 'tone' | 'too_long' | 'other',
  at: string,
  note: string | null = null,
) {
  const u = await insertUser(deps.db, 'reviewer');
  const { lead } = await insertCompanyLead(deps.db, preset);
  await insertDraft(deps.db, {
    leadId: lead.id,
    status: 'rejected',
    rejectionReason: reason,
    reviewNote: note,
    reviewerUserId: u.id,
    updatedAt: new Date(at),
  });
}

describe('rejection-summary', () => {
  it('writes one row for last week, notifies one line, and is idempotent', async () => {
    // 2026-12-14 is a Monday; the week is 2026-12-07 .. 2026-12-13 (IST).
    for (let i = 0; i < 5; i++)
      await reject(i % 2 ? 'IN' : 'US', 'tone', '2026-12-09T06:00:00Z', 'pushy');
    for (let i = 0; i < 4; i++) await reject('IN', 'too_long', '2026-12-10T06:00:00Z');
    for (let i = 0; i < 3; i++) await reject('US', 'other', '2026-12-12T06:00:00Z');
    await reject('US', 'tone', '2026-12-13T19:00:00Z'); // Monday 00:30 IST: next week, excluded
    await reject('US', 'tone', '2026-12-06T06:00:00Z'); // previous week, excluded
    const h = createWeeklyReportsHandler(deps);
    await runJob(h, 'rejection-summary', {});
    await runJob(h, 'rejection-summary', {});
    const rows = await deps.db.select().from(weeklyReport);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'rejection_summary', periodStart: '2026-12-07' });
    expect(rows[0]!.payload).toMatchObject({
      total: 12,
      byReason: { tone: 5, too_long: 4, other: 3 },
    });
    expect(sent.map((n) => n.text)).toEqual([
      '12 drafts rejected last week; top reason: tone (5)',
      '12 drafts rejected last week; top reason: tone (5)',
    ]);
  });

  it('says so when nothing was rejected', async () => {
    await runJob(createWeeklyReportsHandler(deps), 'rejection-summary', {});
    expect(sent[0]!.text).toBe('No drafts rejected last week');
  });
});

describe('ab-report', () => {
  it('writes one ab_report row per running experiment, idempotently', async () => {
    await deps.db.insert(experiment).values([
      { key: 'draft-2027q1', promptName: 'draft', arms: ['draft.v1', 'draft.v2'] },
      { key: 'old', promptName: 'draft', arms: ['draft.v1'], status: 'stopped' },
    ]);
    const { company, lead } = await insertCompanyLead(deps.db, 'IN');
    const c = await insertContact(deps.db, { companyId: company.id });
    const d = await insertDraft(deps.db, {
      leadId: lead.id,
      contactId: c.id,
      status: 'sent',
      promptVersion: 'draft.v1',
      experimentKey: 'draft-2027q1',
    });
    await insertMessage(deps.db, {
      leadId: lead.id,
      direction: 'out',
      draftId: d.id,
      sentAt: new Date('2026-12-10T00:00:00Z'),
    });
    const h = createWeeklyReportsHandler(deps);
    await runJob(h, 'ab-report', {});
    await runJob(h, 'ab-report', {});
    const rows = await deps.db.select().from(weeklyReport);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'ab_report', periodStart: '2026-12-14' });
    expect(rows[0]!.payload).toMatchObject({
      experimentKey: 'draft-2027q1',
      status: 'collecting',
      winner: null,
    });
    const arms = (rows[0]!.payload as { arms: { arm: string; sends: number }[] }).arms;
    expect(arms.map((a) => [a.arm, a.sends])).toEqual([
      ['draft.v1', 1],
      ['draft.v2', 0],
    ]);
    expect(sent).toHaveLength(0);
  });
});
