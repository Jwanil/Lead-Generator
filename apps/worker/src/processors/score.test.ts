import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { DEFAULT_SCORING_CONFIG, dealBandText, scoreLead } from '@leadgen/core/scoring';
import { activity, lead, needSignal, scoreEvent } from '@leadgen/db';
import { buildScoringInput } from '@leadgen/db/repo/scoring-input';
import { saveScoringConfig } from '@leadgen/db/repo/scoring-config';
import {
  insertCompanyLead,
  insertContact,
  insertMessage,
  insertUser,
  resetData,
} from '@leadgen/db/testing';
import { jobIds } from '@leadgen/integrations';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createScoreProcessor } from './score';

let deps: TestWorkerDeps;
beforeEach(async () => {
  if (deps) await deps.close();
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterAll(async () => {
  await deps?.close();
});

const run = (
  leadId: string,
  trigger: 'needs_analyzed' | 'reply' | 'config_changed' = 'needs_analyzed',
  messageId?: string,
) =>
  runJob(createScoreProcessor(deps), 'lead', {
    leadId,
    trigger,
    ...(messageId ? { messageId } : {}),
  });

async function addNeed(leadId: string, service: 'website' | 'booking', confidence = 0.9) {
  await deps.db.insert(needSignal).values({
    leadId,
    service,
    evidence: 'No website found',
    confidence,
    source: 'rule',
    ruleKey: 'no_website',
  });
}
const getLead = async (id: string) =>
  (await deps.db.select().from(lead).where(eq(lead.id, id)))[0]!;

const CLASSIFIED = (intent: string) => ({
  intent,
  sentiment: 'positive',
  asks: { price: true, timeline: false, scope: false },
  budget_mentioned: false,
  decision_maker_present: false,
  not_now_until: null,
  objections: [],
  language: 'en',
  non_english: false,
  suggested_next_action: 'reply',
  suggested_reply: null,
  wants_whatsapp: false,
  wants_meeting_link: false,
});

describe('score', () => {
  for (const preset of ['IN', 'US'] as const) {
    it(`${preset}: equals scoreLead of the built input, with explanation and score_event`, async () => {
      const { lead: l } = await insertCompanyLead(deps.db, preset, { campaign: true });
      await insertContact(deps.db, { companyId: l.companyId });
      await addNeed(l.id, 'website');
      await run(l.id);
      const built = (await buildScoringInput(deps.db, l.id))!;
      const expected = scoreLead(built.input, DEFAULT_SCORING_CONFIG);
      const row = await getLead(l.id);
      expect(row.fitScore).toBe(expected.fit);
      expect(row.conversionScore).toBe(expected.conversion);
      expect(row.grade).toBe(expected.grade);
      const ex = row.scoreExplanation as Record<string, unknown>;
      expect((ex.reasons as unknown[]).length).toBeLessThanOrEqual(3);
      expect(ex.allReasons).toBeDefined();
      expect(ex.features).toBeDefined();
      expect(ex.scoringVersion).toBe('1.0.0');
      expect(ex.configVersion).toBe(0);
      expect(ex.dealBand).toBe(dealBandText(DEFAULT_SCORING_CONFIG, preset, 'website'));
      expect(row.scoringVersion).toBe('1.0.0+c0');
      const events = await deps.db.select().from(scoreEvent).where(eq(scoreEvent.leadId, l.id));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ trigger: 'needs_analyzed', scoringVersion: '1.0.0+c0' });
      const acts = (await deps.db.select().from(activity).where(eq(activity.leadId, l.id))).filter(
        (a) => a.type === 'score.updated',
      );
      expect(acts).toHaveLength(1);
      expect(acts[0]!.payload).toEqual({ from: null, to: expected.grade });
    });
  }

  it('IN website deal band is formatted in rupees with lakh grouping', async () => {
    const { lead: l } = await insertCompanyLead(deps.db, 'IN', { campaign: true });
    await addNeed(l.id, 'website');
    await run(l.id);
    const ex = (await getLead(l.id)).scoreExplanation as { dealBand: string };
    expect(ex.dealBand).toContain('₹25,000');
    expect(ex.dealBand).toContain('₹1,50,000');
  });

  it('reachability: role contact, contact form only, phone only', async () => {
    const a = await insertCompanyLead(deps.db, 'US', { campaign: true });
    await insertContact(deps.db, { companyId: a.company.id, roleAddress: true });
    expect((await buildScoringInput(deps.db, a.lead.id))!.input.reachability).toBe('role_email');

    const b = await insertCompanyLead(deps.db, 'US', { campaign: true });
    const { audit } = await import('@leadgen/db');
    await deps.db.insert(audit).values({
      companyId: b.company.id,
      url: 'https://x.example',
      raw: {
        summary: {
          status: 'ok',
          contact: {
            emails: [],
            contactFormUrl: 'https://x.example/contact',
            phoneOnly: false,
            whatsappOnly: false,
          },
        },
      },
    });
    expect((await buildScoringInput(deps.db, b.lead.id))!.input.reachability).toBe('contact_form');

    const c = await insertCompanyLead(deps.db, 'US', { campaign: true });
    expect((await buildScoringInput(deps.db, c.lead.id))!.input.reachability).toBe('phone_only');
  });

  it('engagement comes from classified inbound messages; bounces and auto-replies are ignored', async () => {
    const { lead: l } = await insertCompanyLead(deps.db, 'US', { campaign: true });
    const m1 = await insertMessage(deps.db, {
      leadId: l.id,
      direction: 'in',
      classification: CLASSIFIED('interested'),
      receivedAt: new Date('2026-12-10T10:00:00Z'),
    });
    await insertMessage(deps.db, {
      leadId: l.id,
      direction: 'in',
      isBounce: true,
      classification: CLASSIFIED('not_interested'),
    });
    await insertMessage(deps.db, {
      leadId: l.id,
      direction: 'in',
      isAutoReply: true,
      classification: CLASSIFIED('unsubscribe'),
    });
    const { input } = (await buildScoringInput(deps.db, l.id))!;
    expect(input.hasReply).toBe(true);
    expect(input.engagementEvents.map((e) => e.kind).sort()).toEqual(['asked_price', 'interested']);
    expect(input.engagementEvents.every((e) => e.messageId === m1.id)).toBe(true);
  });

  it('sequence.exhausted activity sets sequenceExhausted', async () => {
    const { lead: l } = await insertCompanyLead(deps.db, 'US', { campaign: true });
    await deps.db
      .insert(activity)
      .values({ leadId: l.id, actor: 'system', type: 'sequence.exhausted' });
    expect((await buildScoringInput(deps.db, l.id))!.input.sequenceExhausted).toBe(true);
  });

  it('flags: 10+ locations is a chain; marketing agency is a competitor', async () => {
    const { lead: l } = await insertCompanyLead(deps.db, 'US', {
      campaign: true,
      company: { locationsCount: 12, category: 'marketing_agency' },
    });
    const { input } = (await buildScoringInput(deps.db, l.id))!;
    expect(input.flags).toEqual({ franchiseOfChain: true, competitorAgency: true });
  });

  it('reply trigger with grade A enqueues notify; grade B does not', async () => {
    const { lead: l } = await insertCompanyLead(deps.db, 'IN', { campaign: true });
    await insertContact(deps.db, { companyId: l.companyId });
    await addNeed(l.id, 'website', 1);
    const m = await insertMessage(deps.db, {
      leadId: l.id,
      direction: 'in',
      classification: {
        ...CLASSIFIED('meeting_request'),
        asks: { price: true, timeline: true, scope: true },
        budget_mentioned: true,
      },
    });
    await run(l.id, 'reply', m.id);
    const row = await getLead(l.id);
    const notify = deps.enqueued.filter((j) => j.queue === 'notify');
    expect(row.grade).toBe('A');
    expect(notify).toHaveLength(1);
    expect(notify[0]!.opts?.jobId).toBe(jobIds.notify(m.id));

    const { lead: l2 } = await insertCompanyLead(deps.db, 'US', { campaign: true });
    const m2 = await insertMessage(deps.db, {
      leadId: l2.id,
      direction: 'in',
      classification: {
        ...CLASSIFIED('other'),
        asks: { price: false, timeline: false, scope: false },
      },
    });
    await run(l2.id, 'reply', m2.id);
    expect((await getLead(l2.id)).grade).not.toBe('A');
    expect(deps.enqueued.filter((j) => j.queue === 'notify')).toHaveLength(1);
  });

  it('config version 2 gives scoring_version 1.0.0+c2', async () => {
    const u = await insertUser(deps.db);
    await saveScoringConfig(deps.db, DEFAULT_SCORING_CONFIG, 'v1', u.id);
    await saveScoringConfig(deps.db, DEFAULT_SCORING_CONFIG, 'v2', u.id);
    const { lead: l } = await insertCompanyLead(deps.db, 'US', { campaign: true });
    await run(l.id, 'config_changed');
    expect((await getLead(l.id)).scoringVersion).toBe('1.0.0+c2');
  });
});
