import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { assignArm } from '@leadgen/core/experiments';
import { activity, draft as draftTable, experiment, needSignal } from '@leadgen/db';
import {
  insertCompanyLead,
  insertContact,
  insertMessage,
  insertUser,
  resetData,
  reviewPolicies,
  type Preset,
} from '@leadgen/db/testing';
import { addSuppression } from '@leadgen/db/repo/suppression';
import { FakeLlmProvider } from '@leadgen/integrations/llm';
import type { LlmRequest } from '@leadgen/integrations/llm';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createDraftProcessor } from './draft';

vi.mock('@leadgen/prompts', async (orig) => {
  const m = await orig<typeof import('@leadgen/prompts')>();
  return {
    ...m,
    // Test-only second arm: v1 text under the name draft.v2 (the prompt files are not ours).
    loadPrompt: (name: 'draft' | 'analyze-needs' | 'classify-reply', n: number) =>
      n === 2 ? { ...m.loadPrompt(name, 1), version: `${name}.v2` } : m.loadPrompt(name, n),
  };
});

let deps: TestWorkerDeps;
const prompts: LlmRequest[] = [];
const respond = { fn: undefined as undefined | ((req: LlmRequest) => unknown) };

beforeEach(async () => {
  prompts.length = 0;
  respond.fn = undefined;
  deps = await createTestWorkerDeps({
    integrations: {
      llm: new FakeLlmProvider({
        responders: {
          draft: (req) => {
            prompts.push(req);
            return respond.fn
              ? respond.fn(req)
              : {
                  subject: 'A quick idea for your business',
                  body: 'Hello, I noticed you have no website listed (F1). We build simple sites. Would a short reply help?',
                  evidence_refs: ['F1'],
                  offer: 'website',
                };
          },
        },
      }),
    },
  });
  await resetData(deps.db);
  const admin = await insertUser(deps.db, 'admin');
  await reviewPolicies(deps.db, admin.id);
});
afterAll(async () => {
  await deps?.close();
});

async function seed(
  market: Preset,
  stage: 'new' | 'qualified' | 'contacted' | 'replied' = 'qualified',
) {
  const { company, lead } = await insertCompanyLead(deps.db, market, { lead: { stage } });
  const contact = await insertContact(deps.db, { companyId: company.id, roleAddress: true });
  await deps.db.insert(needSignal).values([
    {
      leadId: lead.id,
      service: 'website',
      evidence: 'No website listed',
      confidence: 0.9,
      source: 'rule',
    },
    {
      leadId: lead.id,
      service: 'booking',
      evidence: 'No online booking',
      confidence: 0.6,
      source: 'llm',
    },
  ]);
  return { company, lead, contact };
}

const run = (data: Parameters<typeof runJob<'draft'>>[2]) =>
  runJob(createDraftProcessor(deps), 'create', data);
const drafts = (leadId: string) =>
  deps.db.select().from(draftTable).where(eq(draftTable.leadId, leadId));
const acts = async (leadId: string, type: string) =>
  (await deps.db.select().from(activity).where(eq(activity.leadId, leadId))).filter(
    (a) => a.type === type,
  );

describe.each(['IN', 'US'] as const)('draft: first touch (%s)', (market) => {
  it('creates one evidence-checked pending draft', async () => {
    const { lead, contact } = await seed(market);
    await run({ leadId: lead.id, kind: 'first_touch' });
    const rows = await drafts(lead.id);
    expect(rows).toHaveLength(1);
    const d = rows[0]!;
    expect(d).toMatchObject({
      status: 'pending_approval',
      language: 'en',
      contactId: contact.id,
      kind: 'first_touch',
      followUpNumber: null,
      model: 'claude-sonnet-5-5',
      provider: 'fake',
      promptVersion: 'draft.v1',
      experimentKey: null,
    });
    expect(d.originalSubject).toBe(d.subject);
    expect(d.originalBody).toBe(d.body);
    expect(d.evidence).toMatchObject({ facts: [{ id: 'F1', text: 'No website listed' }] });
    expect((d.evidence as { facts: unknown[] }).facts).toHaveLength(1);
    expect(await acts(lead.id, 'draft.created')).toHaveLength(1);
    const p = prompts[0]!.prompt;
    expect(p).toContain(`currency: ${market === 'IN' ? 'INR' : 'USD'}`);
    expect(p).toContain('mention WhatsApp as a contact option: false');
    expect(p).toContain(`country: ${market}`);

    await run({ leadId: lead.id, kind: 'first_touch' });
    expect(await drafts(lead.id)).toHaveLength(1);
    expect(prompts).toHaveLength(1);
  });
});

describe('draft: gate', () => {
  it('blocks a suppressed contact', async () => {
    const { lead, contact } = await seed('US');
    await addSuppression(deps.db, { email: contact.email, reason: 'manual' });
    await run({ leadId: lead.id, kind: 'first_touch', contactId: contact.id });
    expect(await drafts(lead.id)).toHaveLength(0);
    const [a] = await acts(lead.id, 'draft.blocked');
    expect(a?.payload).toEqual({ reasons: ['email_suppressed'] });
    expect(prompts).toHaveLength(0);
  });
  it('blocks a lead that is not qualified', async () => {
    const { lead } = await seed('IN', 'new');
    await run({ leadId: lead.id, kind: 'first_touch' });
    expect(await drafts(lead.id)).toHaveLength(0);
    expect((await acts(lead.id, 'draft.blocked'))[0]?.payload).toEqual({
      reasons: ['wrong_stage'],
    });
  });
  it('blocks when no contact is eligible', async () => {
    const { lead, contact } = await seed('US');
    await addSuppression(deps.db, { email: contact.email, reason: 'manual' });
    await run({ leadId: lead.id, kind: 'first_touch' });
    expect((await acts(lead.id, 'draft.blocked'))[0]?.payload).toEqual({
      reasons: ['no_contact'],
    });
  });
  it('does not block a US lead at 23:30 CST (windows are checked at send)', async () => {
    deps.now = () => new Date('2026-12-14T05:30:00Z');
    const { lead } = await seed('US');
    await run({ leadId: lead.id, kind: 'first_touch' });
    expect(await drafts(lead.id)).toHaveLength(1);
  });
  it('blocks a first touch when there are no needs to cite', async () => {
    const { lead } = await seed('US');
    await deps.db.delete(needSignal).where(eq(needSignal.leadId, lead.id));
    await run({ leadId: lead.id, kind: 'first_touch' });
    expect((await acts(lead.id, 'draft.blocked'))[0]?.payload).toEqual({ reasons: ['no_needs'] });
  });
});

describe('draft: invalid output', () => {
  const long = Array.from({ length: 200 }, () => 'word').join(' ');
  const bad = { subject: 'Idea', body: long, evidence_refs: ['F1'], offer: 'website' };

  it('retries once with the problems, then records draft.invalid', async () => {
    const { lead } = await seed('US');
    respond.fn = () => bad;
    await run({ leadId: lead.id, kind: 'first_touch' });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]!.prompt).toContain('too_long');
    expect(await drafts(lead.id)).toHaveLength(0);
    expect((await acts(lead.id, 'draft.invalid'))[0]?.payload).toEqual({ problems: ['too_long'] });
  });
  it('accepts a repaired second attempt', async () => {
    const { lead } = await seed('IN');
    let n = 0;
    respond.fn = () =>
      n++ === 0
        ? bad
        : {
            subject: 'Idea',
            body: 'Hello, short note (F1).',
            evidence_refs: ['F1'],
            offer: 'website',
          };
    await run({ leadId: lead.id, kind: 'first_touch' });
    expect(await drafts(lead.id)).toHaveLength(1);
  });
});

describe('draft: replies', () => {
  it('copies a suggested reply without calling the LLM', async () => {
    const { lead, contact } = await seed('IN', 'replied');
    const inbound = await insertMessage(deps.db, {
      leadId: lead.id,
      contactId: contact.id,
      direction: 'in',
      model: 'claude-haiku-5-5',
      provider: 'fake',
      promptVersion: 'classify-reply.v1',
    });
    await run({
      leadId: lead.id,
      kind: 'reply',
      inReplyToMessageId: inbound.id,
      suggested: { subject: 'Thanks for getting back to us', body: 'Happy to share more.' },
    });
    expect(prompts).toHaveLength(0);
    const [d] = await drafts(lead.id);
    expect(d).toMatchObject({
      kind: 'reply',
      contactId: contact.id,
      inReplyToMessageId: inbound.id,
      model: 'claude-haiku-5-5',
      provider: 'fake',
      promptVersion: 'classify-reply.v1',
      status: 'pending_approval',
    });
  });
  it('rejects a suggested reply that breaks the reply rules', async () => {
    const { lead, contact } = await seed('US', 'replied');
    const inbound = await insertMessage(deps.db, {
      leadId: lead.id,
      contactId: contact.id,
      direction: 'in',
    });
    await run({
      leadId: lead.id,
      kind: 'reply',
      inReplyToMessageId: inbound.id,
      suggested: { subject: 'Re: hello', body: 'Visit https://spam.example now' },
    });
    expect(await drafts(lead.id)).toHaveLength(0);
    expect((await acts(lead.id, 'draft.invalid'))[0]?.payload).toEqual({
      problems: ['contains_link'],
    });
  });
  it('writes a reply with the LLM, quoting only unquoted inbound text, and offers WhatsApp for IN', async () => {
    const { lead, contact } = await seed('IN', 'replied');
    const inbound = await insertMessage(deps.db, {
      leadId: lead.id,
      contactId: contact.id,
      direction: 'in',
      bodyText: 'Yes please tell me more\n> original quoted line',
      classification: { intent: 'interested' },
    });
    respond.fn = () => ({
      subject: 'Following up',
      body: 'Thanks for replying. Happy to explain more.',
      evidence_refs: [],
      offer: 'website',
    });
    await run({ leadId: lead.id, kind: 'reply', inReplyToMessageId: inbound.id });
    expect(await drafts(lead.id)).toHaveLength(1);
    const p = prompts[0]!.prompt;
    expect(p).toContain('Yes please tell me more');
    expect(p).not.toContain('original quoted line');
    expect(p).toContain('mention WhatsApp as a contact option: true');
  });
});

describe('draft: follow-ups', () => {
  it('bounce retry writes a first-touch style follow_up to the second contact', async () => {
    const { company, lead, contact } = await seed('US', 'contacted');
    const second = await insertContact(deps.db, { companyId: company.id, roleAddress: true });
    await run({
      leadId: lead.id,
      kind: 'follow_up',
      contactId: second.id,
      reason: 'bounce_retry',
    });
    const [d] = await drafts(lead.id);
    expect(d).toMatchObject({ kind: 'follow_up', followUpNumber: null, contactId: second.id });
    expect(d!.contactId).not.toBe(contact.id);
    expect(prompts[0]!.prompt).toContain('kind: first_touch');
  });
  it('numbered follow-up goes to the first-touch contact and is written as a follow-up', async () => {
    const { company, lead, contact } = await seed('US', 'contacted');
    await insertContact(deps.db, { companyId: company.id, roleAddress: true });
    const first = await deps.db
      .insert(draftTable)
      .values({
        leadId: lead.id,
        contactId: contact.id,
        kind: 'first_touch',
        subject: 's',
        body: 'b',
        status: 'sent',
      })
      .returning();
    await insertMessage(deps.db, {
      leadId: lead.id,
      contactId: contact.id,
      direction: 'out',
      draftId: first[0]!.id,
    });
    await run({ leadId: lead.id, kind: 'follow_up', followUpNumber: 1, reason: 'sequence' });
    const rows = (await drafts(lead.id)).filter((d) => d.kind === 'follow_up');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ followUpNumber: 1, contactId: contact.id });
    expect(prompts[0]!.prompt).toContain('kind: follow_up');
    expect(prompts[0]!.prompt).toContain('follow_up_number: 1');
    await run({ leadId: lead.id, kind: 'follow_up', followUpNumber: 1, reason: 'sequence' });
    expect((await drafts(lead.id)).filter((d) => d.kind === 'follow_up')).toHaveLength(1);
  });
});

describe('draft: A/B arms', () => {
  it('uses the arm assigned to the lead and records it', async () => {
    await deps.db.insert(experiment).values({
      key: 'draft-2027q1',
      promptName: 'draft',
      arms: ['draft.v1', 'draft.v2'],
    });
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const { lead } = await seed('US');
      await run({ leadId: lead.id, kind: 'first_touch' });
      const [d] = await drafts(lead.id);
      const arm = assignArm('draft-2027q1', lead.id, ['draft.v1', 'draft.v2']);
      expect(d).toMatchObject({ experimentKey: 'draft-2027q1', promptVersion: arm });
      seen.add(arm);
    }
    expect(seen.size).toBe(2);
  });
});
