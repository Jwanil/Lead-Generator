import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { activity, experiment, lead as leadTable, needSignal } from '../schema';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  resetData,
  type Preset,
} from '../testing';
import {
  clearNextAction,
  createDraft,
  followUpCandidates,
  loadDraftingContext,
  notNowDue,
  openDraftExists,
  runningExperiment,
} from './drafts';
import { addSuppression } from './suppression';

const { db, pool } = createTestDb();
beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

const NOW = new Date('2026-12-18T06:00:00Z');
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

async function seed(market: Preset, stage: 'qualified' | 'contacted' | 'replied' = 'qualified') {
  const { company, lead } = await insertCompanyLead(db, market, { lead: { stage } });
  const contact = await insertContact(db, { companyId: company.id, roleAddress: true });
  await db.insert(needSignal).values([
    {
      leadId: lead.id,
      service: 'website',
      evidence: 'No website',
      confidence: 0.9,
      source: 'rule',
    },
    { leadId: lead.id, service: 'booking', evidence: 'No booking', confidence: 0.6, source: 'llm' },
  ]);
  return { company, lead, contact };
}

describe.each(['IN', 'US'] as const)('loadDraftingContext (%s)', (market) => {
  it('assembles needs, facts, contacts and thread', async () => {
    const { company, lead, contact } = await seed(market);
    const sup = await insertContact(db, {
      companyId: company.id,
      email: `blocked-${market.toLowerCase()}-w22@suppressed.example`,
    });
    await addSuppression(db, { email: sup.email, reason: 'manual' });
    await insertMessage(db, { leadId: lead.id, direction: 'out', sentAt: days(2) });
    await insertMessage(db, {
      leadId: lead.id,
      direction: 'in',
      receivedAt: days(1),
      bodyText: 'hi',
    });
    const ctx = (await loadDraftingContext(db, lead.id))!;
    expect(ctx.country).toBe(market);
    expect(ctx.currency).toBe(market === 'IN' ? 'INR' : 'USD');
    expect(ctx.stage).toBe('qualified');
    expect(ctx.needs.map((n) => n.service)).toEqual(['website', 'booking']);
    expect(ctx.facts).toEqual([
      { id: 'F1', text: 'No website' },
      { id: 'F2', text: 'No booking' },
    ]);
    expect(ctx.contacts.find((c) => c.id === contact.id)?.suppressed).toBe(false);
    expect(ctx.contacts.find((c) => c.id === sup.id)?.suppressed).toBe(true);
    expect(ctx.thread.map((m) => m.direction)).toEqual(['out', 'in']);
    expect(ctx.companyLabel).toBe(company.name);
  });
  it('returns null for an unknown lead', async () => {
    expect(await loadDraftingContext(db, '00000000-0000-0000-0000-000000000000')).toBeNull();
  });
});

describe('createDraft / openDraftExists', () => {
  it('creates a pending draft that mirrors the original text', async () => {
    const { lead, contact } = await seed('US');
    expect(await openDraftExists(db, lead.id, 'first_touch', null)).toBe(false);
    const id = await createDraft(db, {
      leadId: lead.id,
      contactId: contact.id,
      kind: 'first_touch',
      followUpNumber: null,
      inReplyToMessageId: null,
      subject: 'S',
      body: 'B',
      evidence: { facts: [] },
      model: 'm',
      provider: 'fake',
      promptVersion: 'draft.v1',
      experimentKey: null,
    });
    const row = await db.query.draft.findFirst({ where: (d, { eq: e }) => e(d.id, id) });
    expect(row).toMatchObject({
      status: 'pending_approval',
      language: 'en',
      originalSubject: 'S',
      originalBody: 'B',
    });
    expect(await openDraftExists(db, lead.id, 'first_touch', null)).toBe(true);
    expect(await openDraftExists(db, lead.id, 'follow_up', 1)).toBe(false);
  });
  it('a rejected first touch can be redrafted, a rejected numbered follow-up cannot', async () => {
    const { lead } = await seed('US');
    await insertDraft(db, { leadId: lead.id, status: 'rejected' });
    await insertDraft(db, {
      leadId: lead.id,
      kind: 'follow_up',
      followUpNumber: 1,
      status: 'rejected',
    });
    expect(await openDraftExists(db, lead.id, 'first_touch', null)).toBe(false);
    expect(await openDraftExists(db, lead.id, 'follow_up', 1)).toBe(true);
  });
});

describe('runningExperiment', () => {
  it('returns the running draft experiment only', async () => {
    expect(await runningExperiment(db, 'draft')).toBeNull();
    await db.insert(experiment).values({
      key: 'old',
      promptName: 'draft',
      arms: ['draft.v1'],
      status: 'stopped',
    });
    await db.insert(experiment).values({
      key: 'draft-2027q1',
      promptName: 'draft',
      arms: ['draft.v1', 'draft.v2'],
    });
    expect(await runningExperiment(db, 'draft')).toEqual({
      key: 'draft-2027q1',
      arms: ['draft.v1', 'draft.v2'],
    });
  });
});

describe('followUpCandidates', () => {
  it('lists contacted leads with their sent follow-ups; replies and auto-replies', async () => {
    const a = await seed('IN', 'contacted');
    const d1 = await insertDraft(db, {
      leadId: a.lead.id,
      contactId: a.contact.id,
      status: 'sent',
    });
    await insertMessage(db, {
      leadId: a.lead.id,
      direction: 'out',
      draftId: d1.id,
      sentAt: days(4),
    });
    const f1 = await insertDraft(db, {
      leadId: a.lead.id,
      kind: 'follow_up',
      followUpNumber: 1,
      status: 'sent',
    });
    await insertMessage(db, {
      leadId: a.lead.id,
      direction: 'out',
      draftId: f1.id,
      sentAt: days(1),
    });
    await insertMessage(db, {
      leadId: a.lead.id,
      direction: 'in',
      isAutoReply: true,
      receivedAt: days(2),
    });
    await db
      .insert(activity)
      .values({ leadId: a.lead.id, actor: 'system', type: 'sequence.exhausted' });

    const b = await seed('US', 'contacted');
    const d2 = await insertDraft(db, {
      leadId: b.lead.id,
      contactId: b.contact.id,
      status: 'sent',
    });
    await insertMessage(db, {
      leadId: b.lead.id,
      direction: 'out',
      draftId: d2.id,
      sentAt: days(4),
    });
    await insertMessage(db, { leadId: b.lead.id, direction: 'in', receivedAt: days(2) });

    const rows = await followUpCandidates(db, NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      leadId: a.lead.id,
      country: 'IN',
      timezone: 'Asia/Kolkata',
      exhaustedRecorded: true,
    });
    expect(rows[0]!.firstTouchSentAt).toEqual(days(4));
    expect(rows[0]!.followUpsSent).toEqual([{ n: 1, sentAt: days(1) }]);
  });
});

describe('notNowDue', () => {
  it('finds replied leads whose date has come and clears it', async () => {
    const a = await seed('US', 'replied');
    const m = await insertMessage(db, {
      leadId: a.lead.id,
      direction: 'in',
      classification: { intent: 'not_now' },
    });
    await db
      .update(leadTable)
      .set({ nextActionAt: days(1) })
      .where(eq(leadTable.id, a.lead.id));
    const future = await seed('IN', 'replied');
    await insertMessage(db, {
      leadId: future.lead.id,
      direction: 'in',
      classification: { intent: 'not_now' },
    });
    await db
      .update(leadTable)
      .set({ nextActionAt: new Date(NOW.getTime() + 86_400_000) })
      .where(eq(leadTable.id, future.lead.id));
    expect(await notNowDue(db, NOW)).toEqual([{ leadId: a.lead.id, inboundMessageId: m.id }]);
    await clearNextAction(db, a.lead.id);
    expect(await notNowDue(db, NOW)).toEqual([]);
  });
});
