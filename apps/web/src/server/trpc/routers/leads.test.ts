import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { activity, lead } from '@leadgen/db';
import { createTestDb, insertCompanyLead, resetData } from '@leadgen/db/testing';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
afterAll(() => pool.end());
beforeEach(() => resetData(db));
afterEach(() => {
  vi.useRealTimers();
});

const LIST = {
  filters: {},
  sort: { key: 'conversion', dir: 'desc' },
  page: 1,
  pageSize: 50,
} as const;

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (err) {
    return err instanceof TRPCError ? err.code : 'OTHER';
  }
}

describe.each(['IN', 'US'] as const)('leads router (%s)', (preset) => {
  it('list returns rows and total, filtered', async () => {
    const a = await insertCompanyLead(db, preset, { lead: { grade: 'A', conversionScore: 90 } });
    await insertCompanyLead(db, preset, { lead: { grade: 'C', conversionScore: 10 } });
    const t = await createTestCaller({ db, role: 'viewer' });
    const all = await t.caller.leads.list(LIST);
    expect(all.total).toBe(2);
    const onlyA = await t.caller.leads.list({ ...LIST, filters: { grade: ['A'] } });
    expect(onlyA.rows.map((r) => r.id)).toEqual([a.lead.id]);
    const opts = await t.caller.leads.filterOptions();
    expect(opts.cities.map((c) => c.country)).toContain(preset);
  });

  it('queueDrafts qualifies a new lead and enqueues a manual first_touch draft', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T05:30:10Z'));
    const { lead: l } = await insertCompanyLead(db, preset);
    const t = await createTestCaller({ db, role: 'sales' });
    const r = await t.caller.leads.queueDrafts({ ids: [l.id] });
    expect(r.queued).toEqual([l.id]);
    expect(r.skipped).toEqual([]);
    const [row] = await db.select().from(lead).where(eq(lead.id, l.id));
    expect(row!.stage).toBe('qualified');
    const acts = await db.select().from(activity).where(eq(activity.leadId, l.id));
    const stage = acts.find((x) => x.type === 'stage.changed');
    expect(stage?.actor).toBe('user');
    expect(stage?.payload).toMatchObject({ event: 'qualify', userId: t.userId });
    expect(t.enqueued).toHaveLength(1);
    expect(t.enqueued[0]).toMatchObject({
      queue: 'draft',
      name: 'create',
      opts: { jobId: `draft.first.${l.id}.202612140530` },
      data: { leadId: l.id, kind: 'first_touch', reason: 'manual' },
    });
  });

  it('queueDrafts on an already qualified lead enqueues once when repeated in the same minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T05:30:10Z'));
    const { lead: l } = await insertCompanyLead(db, preset, { lead: { stage: 'qualified' } });
    const t = await createTestCaller({ db, role: 'sales' });
    await t.caller.leads.queueDrafts({ ids: [l.id] });
    vi.setSystemTime(new Date('2026-12-14T05:30:50Z'));
    await t.caller.leads.queueDrafts({ ids: [l.id] });
    expect(t.enqueued).toHaveLength(1);
  });

  it('queueDrafts queues a later re-request (e.g. after the first draft was rejected)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T05:30:10Z'));
    const { lead: l } = await insertCompanyLead(db, preset, { lead: { stage: 'qualified' } });
    const t = await createTestCaller({ db, role: 'sales' });
    await t.caller.leads.queueDrafts({ ids: [l.id] });
    vi.setSystemTime(new Date('2026-12-14T06:10:00Z'));
    await t.caller.leads.queueDrafts({ ids: [l.id] });
    expect(t.enqueued.map((j) => j.opts?.jobId)).toEqual([
      `draft.first.${l.id}.202612140530`,
      `draft.first.${l.id}.202612140610`,
    ]);
  });

  it('queueDrafts skips a lost lead with wrong_stage and leaves it alone', async () => {
    const { lead: l } = await insertCompanyLead(db, preset, { lead: { stage: 'lost' } });
    const t = await createTestCaller({ db, role: 'admin' });
    const r = await t.caller.leads.queueDrafts({ ids: [l.id] });
    expect(r.queued).toEqual([]);
    expect(r.skipped).toEqual([{ id: l.id, reason: 'wrong_stage' }]);
    expect(t.enqueued).toHaveLength(0);
    const [row] = await db.select().from(lead).where(eq(lead.id, l.id));
    expect(row!.stage).toBe('lost');
  });

  it('bulkQualify qualifies new leads and skips others', async () => {
    const a = await insertCompanyLead(db, preset);
    const b = await insertCompanyLead(db, preset, { lead: { stage: 'contacted' } });
    const t = await createTestCaller({ db, role: 'reviewer' });
    const r = await t.caller.leads.bulkQualify({ ids: [a.lead.id, b.lead.id] });
    expect(r.changed).toBe(1);
    expect(r.skipped).toEqual([{ id: b.lead.id, reason: 'wrong_stage' }]);
  });

  it('bulkDisqualify sets the stage and the reason', async () => {
    const a = await insertCompanyLead(db, preset);
    const t = await createTestCaller({ db, role: 'sales' });
    const r = await t.caller.leads.bulkDisqualify({ ids: [a.lead.id], reason: 'chain business' });
    expect(r.changed).toBe(1);
    const [row] = await db.select().from(lead).where(eq(lead.id, a.lead.id));
    expect(row!.stage).toBe('disqualified');
    expect(row!.disqualifiedReason).toBe('chain business');
  });

  it('bulkDisqualify needs a reason', async () => {
    const a = await insertCompanyLead(db, preset);
    const t = await createTestCaller({ db, role: 'sales' });
    expect(await code(t.caller.leads.bulkDisqualify({ ids: [a.lead.id], reason: '  ' }))).toBe(
      'BAD_REQUEST',
    );
  });
});

describe('leads router permissions', () => {
  it('viewer can read but not act; signed out is UNAUTHORIZED', async () => {
    const { lead: l } = await insertCompanyLead(db, 'IN');
    const v = await createTestCaller({ db, role: 'viewer' });
    expect(await code(v.caller.leads.list(LIST))).toBe('OK');
    expect(await code(v.caller.leads.queueDrafts({ ids: [l.id] }))).toBe('FORBIDDEN');
    expect(await code(v.caller.leads.bulkQualify({ ids: [l.id] }))).toBe('FORBIDDEN');
    expect(await code(v.caller.leads.bulkDisqualify({ ids: [l.id], reason: 'x' }))).toBe(
      'FORBIDDEN',
    );
    const out = await createTestCaller({ db, role: null });
    expect(await code(out.caller.leads.list(LIST))).toBe('UNAUTHORIZED');
  });
});
