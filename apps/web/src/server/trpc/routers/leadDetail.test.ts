import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { BudgetExceededError } from '@leadgen/core/usage';
import { activity, lead, meeting, company } from '@leadgen/db';
import {
  createTestDb,
  insertCompanyLead,
  insertMessage,
  resetData,
  type Preset,
} from '@leadgen/db/testing';
import type { Integrations } from '@leadgen/integrations';
import { createTestCaller, WEB_TEST_DB } from '../test-utils';

const { db, pool } = createTestDb(WEB_TEST_DB);
afterAll(() => pool.end());
beforeEach(() => resetData(db));
afterEach(() => {
  vi.useRealTimers();
});

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (err) {
    return err instanceof TRPCError ? err.code : 'OTHER';
  }
}

async function tableCounts(): Promise<Record<string, number>> {
  const r = await db.execute<{ t: string; n: number }>(sql`
    select relname as t, (xpath('/row/c/text()', query_to_xml('select count(*) as c from ' || quote_ident(relname), false, true, '')))[1]::text::int as n
    from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace order by relname`);
  return Object.fromEntries(r.rows.map((x) => [x.t, x.n]));
}

describe.each<Preset>(['IN', 'US'])('leadDetail.get (%s)', (preset) => {
  it('returns every section, and hides the phone before a reply', async () => {
    const { caller } = await createTestCaller({ db, role: 'viewer' });
    const { lead: l } = await insertCompanyLead(db, preset);
    const d = await caller.leadDetail.get({ leadId: l.id });
    expect(d.company.country).toBe(preset);
    expect(d.company.phoneVisible).toBe(false);
    expect(d.company.phoneE164).toBeNull();
    for (const k of [
      'needs',
      'scoreHistory',
      'thread',
      'timeline',
      'contacts',
      'drafts',
      'consents',
      'meetings',
    ] as const) {
      expect(d[k]).toEqual([]);
    }
    await insertMessage(db, { leadId: l.id, direction: 'in' });
    expect((await caller.leadDetail.get({ leadId: l.id })).company.phoneVisible).toBe(true);
  });

  it('is NOT_FOUND for an unknown lead and UNAUTHORIZED when signed out', async () => {
    const { caller } = await createTestCaller({ db });
    expect(
      await code(caller.leadDetail.get({ leadId: '00000000-0000-4000-8000-000000000000' })),
    ).toBe('NOT_FOUND');
    const out = await createTestCaller({ db, role: null });
    expect(
      await code(out.caller.leadDetail.get({ leadId: '00000000-0000-4000-8000-000000000000' })),
    ).toBe('UNAUTHORIZED');
  });
});

describe('livePlaces', () => {
  it('returns live details and reviews and stores nothing', async () => {
    const calls: string[] = [];
    const places = {
      details: async (id: string) => {
        calls.push(`details:${id}`);
        return {
          id,
          displayName: 'Fake Dental',
          rating: 4.5,
          userRatingCount: 120,
          regularOpeningHours: { weekdayDescriptions: ['Monday: 9:00 AM - 5:00 PM'] },
          googleMapsUri: 'https://maps.example/?cid=1',
        };
      },
      reviews: async (id: string) => {
        calls.push(`reviews:${id}`);
        return [{ text: 'Great', rating: 5 }];
      },
    } as unknown as Integrations['places'];
    const { caller } = await createTestCaller({ db, role: 'viewer', integrations: { places } });
    const { lead: l, company: co } = await insertCompanyLead(db, 'IN');
    const before = await tableCounts();
    const r = await caller.leadDetail.livePlaces({ leadId: l.id });
    expect(r).toEqual({
      displayName: 'Fake Dental',
      rating: 4.5,
      userRatingCount: 120,
      openingHours: ['Monday: 9:00 AM - 5:00 PM'],
      googleMapsUri: 'https://maps.example/?cid=1',
      reviews: [{ text: 'Great', rating: 5 }],
    });
    expect(calls).toEqual([`details:${co.placeId}`, `reviews:${co.placeId}`]);
    expect(await tableCounts()).toEqual(before);
  });

  it('reports a spent budget as unavailable', async () => {
    const places = {
      details: async () => {
        throw new BudgetExceededError('google_places', 'details', 'day');
      },
      reviews: async () => [],
    } as unknown as Integrations['places'];
    const { caller } = await createTestCaller({ db, integrations: { places } });
    const { lead: l } = await insertCompanyLead(db, 'US');
    expect(await caller.leadDetail.livePlaces({ leadId: l.id })).toEqual({ unavailable: 'budget' });
  });
});

describe('confirmDetails', () => {
  const input = (leadId: string) => ({
    leadId,
    name: 'Checked Dental',
    phoneE164: '+919800000001',
    addressText: '1 Checked Road',
    confirmed: true as const,
  });

  it('marks the details as manually confirmed', async () => {
    const { caller, userId } = await createTestCaller({ db, role: 'sales' });
    const { lead: l, company: co } = await insertCompanyLead(db, 'IN');
    await caller.leadDetail.confirmDetails(input(l.id));
    const [row] = await db.select().from(company).where(eq(company.id, co.id));
    expect(row).toMatchObject({
      nameSource: 'manual',
      phoneSource: 'manual',
      addressSource: 'manual',
      confirmedBy: userId,
    });
    const acts = await db.select().from(activity).where(eq(activity.leadId, l.id));
    expect(acts.map((a) => a.type)).toContain('details.confirmed');
  });

  describe.each<Preset>(['IN', 'US'])('partial confirm (%s)', (preset) => {
    it('keeps the stored phone when none is sent and marks only changed fields manual', async () => {
      const { caller } = await createTestCaller({ db, role: 'sales' });
      const { lead: l, company: co } = await insertCompanyLead(db, preset);
      const [before] = await db.select().from(company).where(eq(company.id, co.id));
      await caller.leadDetail.confirmDetails({
        leadId: l.id,
        name: 'Renamed Co',
        confirmed: true,
      });
      const [row] = await db.select().from(company).where(eq(company.id, co.id));
      expect(row!.phoneE164).toBe(before!.phoneE164);
      expect(row!.phoneSource).toBe(before!.phoneSource);
      expect(row!.addressSource).toBe(before!.addressSource);
      expect(row).toMatchObject({ name: 'Renamed Co', nameSource: 'manual' });
    });

    it('does not mark unchanged fields manual', async () => {
      const { caller } = await createTestCaller({ db, role: 'sales' });
      const { lead: l, company: co } = await insertCompanyLead(db, preset);
      const [before] = await db.select().from(company).where(eq(company.id, co.id));
      await caller.leadDetail.confirmDetails({
        leadId: l.id,
        name: before!.name,
        addressText: before!.addressText,
        confirmed: true,
      });
      const [row] = await db.select().from(company).where(eq(company.id, co.id));
      expect(row).toMatchObject({
        nameSource: before!.nameSource,
        phoneSource: before!.phoneSource,
        addressSource: before!.addressSource,
      });
      expect(row!.confirmedAt).toBeInstanceOf(Date);
    });
  });

  it('needs confirmed: true, and is forbidden to a viewer', async () => {
    const viewer = await createTestCaller({ db, role: 'viewer' });
    const { lead: l } = await insertCompanyLead(db, 'US');
    expect(await code(viewer.caller.leadDetail.confirmDetails(input(l.id)))).toBe('FORBIDDEN');
    const staff = await createTestCaller({ db, role: 'sales' });
    expect(
      await code(
        staff.caller.leadDetail.confirmDetails({
          ...input(l.id),
          confirmed: false as unknown as true,
        }),
      ),
    ).toBe('BAD_REQUEST');
  });
});

describe('stageAction', () => {
  it('rejects a transition that does not apply', async () => {
    const { caller } = await createTestCaller({ db, role: 'sales' });
    const { lead: l } = await insertCompanyLead(db, 'IN', { lead: { stage: 'contacted' } });
    expect(await code(caller.leadDetail.stageAction({ leadId: l.id, event: 'mark_won' }))).toBe(
      'BAD_REQUEST',
    );
  });

  it('meeting_booked changes the stage and records a manual meeting', async () => {
    const { caller } = await createTestCaller({ db, role: 'sales' });
    const { lead: l } = await insertCompanyLead(db, 'US', { lead: { stage: 'replied' } });
    await caller.leadDetail.stageAction({ leadId: l.id, event: 'meeting_booked' });
    const [row] = await db.select().from(lead).where(eq(lead.id, l.id));
    expect(row!.stage).toBe('meeting_booked');
    const m = await db.select().from(meeting).where(eq(meeting.leadId, l.id));
    expect(m).toHaveLength(1);
    expect(m[0]!.source).toBe('manual');
  });
});

describe('notes and next action', () => {
  it('addNote writes a user note activity', async () => {
    const { caller } = await createTestCaller({ db, role: 'sales' });
    const { lead: l } = await insertCompanyLead(db, 'IN');
    await caller.leadDetail.addNote({ leadId: l.id, text: 'Called the front desk' });
    const [a] = await db.select().from(activity).where(eq(activity.leadId, l.id));
    expect(a).toMatchObject({
      type: 'note',
      actor: 'user',
      payload: { text: 'Called the front desk' },
    });
  });

  it('setNextAction sets and clears next_action_at', async () => {
    const { caller } = await createTestCaller({ db, role: 'sales' });
    const { lead: l } = await insertCompanyLead(db, 'IN');
    const at = new Date('2026-12-20T09:00:00Z');
    await caller.leadDetail.setNextAction({ leadId: l.id, at });
    expect((await db.select().from(lead).where(eq(lead.id, l.id)))[0]!.nextActionAt).toEqual(at);
    await caller.leadDetail.setNextAction({ leadId: l.id, at: null });
    expect((await db.select().from(lead).where(eq(lead.id, l.id)))[0]!.nextActionAt).toBeNull();
  });

  it('a viewer cannot write', async () => {
    const { caller } = await createTestCaller({ db, role: 'viewer' });
    const { lead: l } = await insertCompanyLead(db, 'IN');
    expect(await code(caller.leadDetail.addNote({ leadId: l.id, text: 'x' }))).toBe('FORBIDDEN');
    expect(await code(caller.leadDetail.setNextAction({ leadId: l.id, at: null }))).toBe(
      'FORBIDDEN',
    );
    expect(await code(caller.leadDetail.rescore({ leadId: l.id }))).toBe('FORBIDDEN');
  });
});

describe('draftEmail and rescore', () => {
  it('qualifies a new lead and enqueues one first-touch draft job', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T05:30:10Z'));
    const { caller, enqueued } = await createTestCaller({ db, role: 'sales' });
    const { lead: l } = await insertCompanyLead(db, 'IN');
    await caller.leadDetail.draftEmail({ leadId: l.id });
    expect((await db.select().from(lead).where(eq(lead.id, l.id)))[0]!.stage).toBe('qualified');
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      queue: 'draft',
      data: { leadId: l.id, kind: 'first_touch', reason: 'manual' },
      opts: { jobId: `draft.first.${l.id}.202612140530` },
    });
  });

  it('a second request a minute or more later is queued again; one in the same minute is not', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T05:30:10Z'));
    const { caller, enqueued } = await createTestCaller({ db, role: 'sales' });
    const { lead: l } = await insertCompanyLead(db, 'US', { lead: { stage: 'qualified' } });
    await caller.leadDetail.draftEmail({ leadId: l.id });
    await caller.leadDetail.draftEmail({ leadId: l.id });
    vi.setSystemTime(new Date('2026-12-14T05:31:00Z'));
    await caller.leadDetail.draftEmail({ leadId: l.id });
    expect(enqueued.map((j) => j.opts?.jobId)).toEqual([
      `draft.first.${l.id}.202612140530`,
      `draft.first.${l.id}.202612140531`,
    ]);
  });

  it('refuses a lead in a stage that cannot be drafted', async () => {
    const { caller, enqueued } = await createTestCaller({ db, role: 'sales' });
    const { lead: l } = await insertCompanyLead(db, 'US', { lead: { stage: 'lost' } });
    expect(await code(caller.leadDetail.draftEmail({ leadId: l.id }))).toBe('BAD_REQUEST');
    expect(enqueued).toHaveLength(0);
  });

  it('rescore enqueues a manual score job', async () => {
    const { caller, enqueued } = await createTestCaller({ db, role: 'sales' });
    const { lead: l } = await insertCompanyLead(db, 'US');
    await caller.leadDetail.rescore({ leadId: l.id });
    expect(enqueued[0]).toMatchObject({
      queue: 'score',
      data: { leadId: l.id, trigger: 'manual' },
    });
  });
});

describe('askGrounding', () => {
  it('is a precondition failure while grounding is off', async () => {
    const { caller } = await createTestCaller({
      db,
      role: 'sales',
      integrations: { grounding: null },
    });
    const { lead: l } = await insertCompanyLead(db, 'IN');
    expect(
      await code(
        caller.leadDetail.askGrounding({ leadId: l.id, question: 'Do they take bookings?' }),
      ),
    ).toBe('PRECONDITION_FAILED');
  });

  it('returns the answer, sources and search entry point, and stores nothing', async () => {
    const grounding = {
      ask: async () => ({
        answer: 'Yes, online.',
        sources: [{ url: 'https://s.example/', title: 'S' }],
        searchEntryPointHtml: '<div>sep</div>',
      }),
    };
    const { caller } = await createTestCaller({ db, role: 'sales', integrations: { grounding } });
    const { lead: l } = await insertCompanyLead(db, 'US');
    const before = await tableCounts();
    const r = await caller.leadDetail.askGrounding({
      leadId: l.id,
      question: 'Do they take bookings?',
    });
    expect(r).toEqual({
      answer: 'Yes, online.',
      sources: [{ url: 'https://s.example/', title: 'S' }],
      searchEntryPointHtml: '<div>sep</div>',
    });
    expect(await tableCounts()).toEqual(before);
  });
});
