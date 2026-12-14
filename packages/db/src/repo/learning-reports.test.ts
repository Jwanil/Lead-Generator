import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { weeklyReport } from '../schema';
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
import { armStats, rejectionsBetween, upsertWeeklyReport } from './learning-reports';

const { db, pool } = createTestDb();
afterAll(() => pool.end());
beforeEach(() => resetData(db));

const KEY = 'draft-2027q1';
const SENT = new Date('2027-01-05T10:00:00Z');
const NOW = new Date('2027-02-20T00:00:00Z');
const days = (n: number) => new Date(SENT.getTime() + n * 86_400_000);

async function firstTouch(
  preset: Preset,
  version: string,
  reply?: { afterDays: number; extra?: Record<string, unknown> },
) {
  const { company, lead } = await insertCompanyLead(db, preset);
  const c = await insertContact(db, { companyId: company.id });
  const d = await insertDraft(db, {
    leadId: lead.id,
    contactId: c.id,
    status: 'sent',
    promptVersion: version,
    experimentKey: KEY,
  });
  await insertMessage(db, { leadId: lead.id, direction: 'out', draftId: d.id, sentAt: SENT });
  if (reply) {
    await insertMessage(db, {
      leadId: lead.id,
      direction: 'in',
      receivedAt: days(reply.afterDays),
      ...reply.extra,
    });
  }
}

describe('armStats', () => {
  it('counts IN and US first touches per arm and replies only inside 14 days', async () => {
    await firstTouch('IN', 'draft.v1');
    await firstTouch('US', 'draft.v1', { afterDays: 3 });
    await firstTouch('US', 'draft.v1', { afterDays: 20 }); // too late
    await firstTouch('IN', 'draft.v2', {
      afterDays: 1,
      extra: { classification: { intent: 'interested' } },
    });
    await firstTouch('US', 'draft.v2', { afterDays: 14 });
    await firstTouch('IN', 'draft.v2', { afterDays: 2, extra: { isAutoReply: true } });
    await firstTouch('US', 'draft.v2', { afterDays: 2, extra: { isBounce: true } });
    // Other experiments, unsent drafts and follow-ups are ignored.
    const { lead } = await insertCompanyLead(db, 'IN');
    await insertDraft(db, { leadId: lead.id, status: 'pending_approval', experimentKey: KEY });
    const stats = await armStats(db, KEY, NOW);
    expect(stats).toEqual([
      { arm: 'draft.v1', sends: 3, replies: 1, positiveReplies: 0 },
      { arm: 'draft.v2', sends: 4, replies: 2, positiveReplies: 1 },
    ]);
    expect(await armStats(db, 'other', NOW)).toEqual([]);
  });

  it('does not count a reply that is after now', async () => {
    await firstTouch('IN', 'draft.v1', { afterDays: 5 });
    const early = await armStats(db, KEY, days(2));
    expect(early[0]!.replies).toBe(0);
  });
});

describe('rejectionsBetween', () => {
  it('returns person rejections in range and skips system ones', async () => {
    const u = await insertUser(db, 'reviewer');
    const { lead } = await insertCompanyLead(db, 'US');
    const mk = (note: string | null, reason: 'tone' | 'other', at: Date) =>
      insertDraft(db, {
        leadId: lead.id,
        status: 'rejected',
        rejectionReason: reason,
        reviewNote: note,
        reviewerUserId: u.id,
        updatedAt: at,
      });
    await mk('too pushy', 'tone', new Date('2026-12-09T00:00:00Z'));
    await mk(null, 'other', new Date('2026-12-10T00:00:00Z'));
    await mk('system:auto-rejected', 'other', new Date('2026-12-10T00:00:00Z'));
    await mk('old', 'tone', new Date('2026-11-01T00:00:00Z'));
    const rows = await rejectionsBetween(
      db,
      new Date('2026-12-07T00:00:00Z'),
      new Date('2026-12-14T00:00:00Z'),
    );
    expect(rows.map((r) => r.note).sort()).toEqual([null, 'too pushy']);
    expect(rows.find((r) => r.note === 'too pushy')).toMatchObject({
      reason: 'tone',
      kind: 'first_touch',
      promptVersion: 'draft.v1',
    });
  });
});

describe('upsertWeeklyReport', () => {
  it('keeps one row per kind and period', async () => {
    await upsertWeeklyReport(db, 'rejection_summary', '2026-12-07', { total: 1 });
    await upsertWeeklyReport(db, 'rejection_summary', '2026-12-07', { total: 2 });
    await upsertWeeklyReport(db, 'ab_report', '2026-12-07', { x: 1 });
    const rows = await db.select().from(weeklyReport);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.kind === 'rejection_summary')!.payload).toEqual({ total: 2 });
  });
});
