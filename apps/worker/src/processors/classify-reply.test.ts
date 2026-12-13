import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { engagementEventsFromClassification, engagementScore } from '@leadgen/core/scoring';
import { WHATSAPP_OFFER_LINE, meetingLinkLine } from '@leadgen/core/mail';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';
import { activity, contact, lead, message, suppression } from '@leadgen/db';
import { applyStageEvent } from '@leadgen/db/repo/stages';
import {
  insertCompanyLead,
  insertContact,
  insertMessage,
  resetData,
  type Preset,
} from '@leadgen/db/testing';
import { FakeLlmProvider } from '@leadgen/integrations/llm';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createClassifyReplyProcessor } from './classify-reply';

let deps: TestWorkerDeps;
let calls = 0;
const base = (over: Partial<ClassifyReplyOutput>): ClassifyReplyOutput => ({
  intent: 'other',
  sentiment: 'neutral',
  asks: { price: false, timeline: false, scope: false },
  budget_mentioned: false,
  decision_maker_present: false,
  not_now_until: null,
  objections: [],
  language: 'en',
  non_english: false,
  suggested_next_action: 'none',
  suggested_reply: null,
  wants_whatsapp: false,
  wants_meeting_link: false,
  ...over,
});

async function setup(out: ClassifyReplyOutput | null, text: string, preset: Preset = 'US') {
  calls = 0;
  const llm = new FakeLlmProvider(
    out
      ? {
          responders: {
            classify_reply: () => {
              calls++;
              return out;
            },
          },
        }
      : {},
  );
  deps = await createTestWorkerDeps({ integrations: { llm } });
  await resetData(deps.db);
  const { lead: l, company: co } = await insertCompanyLead(deps.db, preset, {
    lead: { stage: 'contacted' },
  });
  const c = await insertContact(deps.db, { companyId: co.id });
  await insertMessage(deps.db, { leadId: l.id, contactId: c.id, direction: 'out' });
  await applyStageEvent(deps.db, { leadId: l.id, event: 'reply_received', actor: 'system' });
  const m = await insertMessage(deps.db, {
    leadId: l.id,
    contactId: c.id,
    direction: 'in',
    bodyText: text,
  });
  const run = () => runJob(createClassifyReplyProcessor(deps), 'message', { messageId: m.id });
  return { l, c, m, run };
}

const acts = async (leadId: string) =>
  (await deps.db.select().from(activity).where(eq(activity.leadId, leadId))).map((a) => a.type);
const stage = async (leadId: string) =>
  (await deps.db.select().from(lead).where(eq(lead.id, leadId)))[0]!;

afterAll(async () => {
  await deps?.close();
});
beforeEach(async () => {
  await deps?.close();
});

describe('classify-reply', () => {
  it('US interested + price: classifies, rescoring and a draft with the meeting link', async () => {
    const out = base({
      intent: 'interested',
      sentiment: 'positive',
      asks: { price: true, timeline: false, scope: false },
      suggested_next_action: 'reply',
      suggested_reply: { subject: 'Re: site', body: 'Happy to share pricing.' },
      wants_meeting_link: true,
    });
    const { l, m, run } = await setup(out, 'Sounds interesting, what would a new site cost?');
    await run();
    const [row] = await deps.db.select().from(message).where(eq(message.id, m.id));
    expect(row!.classification).toMatchObject({ intent: 'interested', asks: { price: true } });
    expect(row!.model).toBe('claude-haiku-5-5');
    expect(row!.promptVersion).toBe('classify-reply.v1');
    expect(await acts(l.id)).toContain('reply.classified');
    expect(deps.enqueued.find((j) => j.queue === 'score')?.data).toEqual({
      leadId: l.id,
      trigger: 'reply',
      messageId: m.id,
    });
    const d = deps.enqueued.find((j) => j.queue === 'draft')!.data as {
      kind: string;
      inReplyToMessageId: string;
      suggested: { body: string };
    };
    expect(d.kind).toBe('reply');
    expect(d.inReplyToMessageId).toBe(m.id);
    expect(d.suggested.body.endsWith(meetingLinkLine('https://calendar.example/book'))).toBe(true);
    expect(d.suggested.body).not.toContain(WHATSAPP_OFFER_LINE);
    const ev = engagementEventsFromClassification(out, deps.now(), m.id);
    expect(engagementScore(ev).engagement).toBe(55);
  });

  it('IN Hindi not_now sets next_action_at to 10:00 IST, no draft, stage unchanged', async () => {
    const { l, run } = await setup(
      base({ intent: 'not_now', not_now_until: '2027-03-01', language: 'hi', non_english: true }),
      'अभी नहीं, मार्च में बात करते हैं',
      'IN',
    );
    await run();
    const row = await stage(l.id);
    expect(row.nextActionAt?.toISOString()).toBe('2027-03-01T04:30:00.000Z');
    expect(row.stage).toBe('replied');
    expect(deps.enqueued.some((j) => j.queue === 'draft')).toBe(false);
  });

  it('free-text unsubscribe suppresses the contact and loses the lead', async () => {
    const { l, c, run } = await setup(
      base({ intent: 'unsubscribe', sentiment: 'negative', suggested_next_action: 'suppress' }),
      'Please take us off your list',
    );
    await run();
    const [ct] = await deps.db.select().from(contact).where(eq(contact.id, c.id));
    expect(ct!.status).toBe('unsubscribed');
    const sup = await deps.db.select().from(suppression).where(eq(suppression.email, c.email));
    expect(sup.map((s) => s.reason)).toEqual(['unsubscribed']);
    expect((await stage(l.id)).stage).toBe('lost');
    const stageAct = (await deps.db.select().from(activity).where(eq(activity.leadId, l.id))).find(
      (a) => a.type === 'stage.changed' && (a.payload as { to?: string }).to === 'lost',
    );
    expect(stageAct?.actor).toBe('llm');
    expect(deps.enqueued.some((j) => j.queue === 'draft')).toBe(false);
  });

  it('not_interested loses the lead with a reason and drafts nothing', async () => {
    const { l, run } = await setup(
      base({ intent: 'not_interested', suggested_reply: { subject: 's', body: 'b' } }),
      'Not interested, thanks',
    );
    await run();
    const row = await stage(l.id);
    expect(row.stage).toBe('lost');
    expect(row.lostReason).toBe('not_interested');
    expect(deps.enqueued.some((j) => j.queue === 'draft')).toBe(false);
  });

  it('IN wants_whatsapp records an activity but no consent', async () => {
    const { l, run } = await setup(
      base({ intent: 'interested', sentiment: 'positive', wants_whatsapp: true }),
      'WhatsApp me please',
      'IN',
    );
    await run();
    expect(await acts(l.id)).toContain('whatsapp.requested');
    const consent = await deps.db.execute(`select 1 from consent`);
    expect(consent.rows).toHaveLength(0);
  });

  it('IN positive reply gets the WhatsApp offer; US does not', async () => {
    const out = base({
      intent: 'interested',
      sentiment: 'positive',
      suggested_reply: { subject: 's', body: 'Thanks for replying.' },
    });
    const a = await setup(out, 'Interested', 'IN');
    await a.run();
    const d = deps.enqueued.find((j) => j.queue === 'draft')!.data as {
      suggested: { body: string };
    };
    expect(d.suggested.body.endsWith(WHATSAPP_OFFER_LINE)).toBe(true);
    const b = await setup(out, 'Interested', 'US');
    await b.run();
    const d2 = deps.enqueued.find((j) => j.queue === 'draft')!.data as {
      suggested: { body: string };
    };
    expect(d2.suggested.body).not.toContain(WHATSAPP_OFFER_LINE);
  });

  it('is idempotent: a classified message makes no LLM call', async () => {
    const { run } = await setup(
      base({ intent: 'interested', sentiment: 'positive' }),
      'Sounds interesting',
    );
    await run();
    await run();
    expect(calls).toBe(1);
    expect(deps.enqueued.filter((j) => j.queue === 'score')).toHaveLength(1);
  });

  it('never classifies quoted text: the prompt carries only the new words', async () => {
    let seen = '';
    const llm = new FakeLlmProvider({
      responders: {
        classify_reply: (req) => {
          seen = req.prompt;
          return base({});
        },
      },
    });
    deps = await createTestWorkerDeps({ integrations: { llm } });
    await resetData(deps.db);
    const { lead: l } = await insertCompanyLead(deps.db, 'US', { lead: { stage: 'replied' } });
    const m = await insertMessage(deps.db, {
      leadId: l.id,
      direction: 'in',
      bodyText: "Thanks!\n\n> Reply 'unsubscribe' and we will not contact you again.",
    });
    await runJob(createClassifyReplyProcessor(deps), 'message', { messageId: m.id });
    expect(seen).toContain('Thanks!');
    expect(seen).not.toContain('unsubscribe');
  });
});
