import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { activity, draft as draftTable, lead as leadTable } from '@leadgen/db';
import {
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
  reviewPolicies,
  type Preset,
} from '@leadgen/db/testing';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createFollowUpProcessor } from './follow-up';

let deps: TestWorkerDeps;
beforeEach(async () => {
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
  const admin = await insertUser(deps.db, 'admin');
  await reviewPolicies(deps.db, admin.id);
});
afterAll(async () => {
  await deps?.close();
});

const scan = () => runJob(createFollowUpProcessor(deps), 'scan', {});
const at = (iso: string) => {
  deps.now = () => new Date(iso);
};

async function contacted(
  market: Preset,
  firstSent: string,
  followUps: { n: 1 | 2; sentAt: string }[] = [],
) {
  const { company, lead } = await insertCompanyLead(deps.db, market, {
    lead: { stage: 'contacted' },
  });
  const contact = await insertContact(deps.db, { companyId: company.id });
  const first = await insertDraft(deps.db, {
    leadId: lead.id,
    contactId: contact.id,
    status: 'sent',
  });
  await insertMessage(deps.db, {
    leadId: lead.id,
    contactId: contact.id,
    direction: 'out',
    draftId: first.id,
    sentAt: new Date(firstSent),
  });
  for (const f of followUps) {
    const d = await insertDraft(deps.db, {
      leadId: lead.id,
      contactId: contact.id,
      kind: 'follow_up',
      followUpNumber: f.n,
      status: 'sent',
    });
    await insertMessage(deps.db, {
      leadId: lead.id,
      contactId: contact.id,
      direction: 'out',
      draftId: d.id,
      sentAt: new Date(f.sentAt),
    });
  }
  return { lead, contact };
}

describe('follow-up scan', () => {
  it('IN: enqueues follow-up 1 on the fourth business day, not before', async () => {
    const { lead } = await contacted('IN', '2026-12-14T04:00:00Z');
    at('2026-12-17T05:00:00Z');
    await scan();
    expect(deps.enqueued.filter((j) => j.queue === 'draft')).toHaveLength(0);
    at('2026-12-18T05:00:00Z');
    await scan();
    expect(deps.enqueued.filter((j) => j.queue === 'draft')).toEqual([
      {
        queue: 'draft',
        name: 'create',
        data: { leadId: lead.id, kind: 'follow_up', followUpNumber: 1, reason: 'sequence' },
        opts: { jobId: `draft.followup.${lead.id}.1` },
      },
    ]);
    await scan();
    expect(deps.enqueued.filter((j) => j.queue === 'draft')).toHaveLength(1);
  });

  it('US: enqueues follow-up 2 after follow-up 1 went out', async () => {
    const { lead } = await contacted('US', '2026-12-17T16:00:00Z', [
      { n: 1, sentAt: '2026-12-23T16:00:00Z' },
    ]);
    at('2027-01-04T15:00:00Z');
    await scan();
    const jobs = deps.enqueued.filter((j) => j.queue === 'draft');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      data: { leadId: lead.id, followUpNumber: 2, kind: 'follow_up', reason: 'sequence' },
      opts: { jobId: `draft.followup.${lead.id}.2` },
    });
  });

  it('does nothing after an inbound reply', async () => {
    const { lead } = await contacted('IN', '2026-12-14T04:00:00Z');
    await insertMessage(deps.db, {
      leadId: lead.id,
      direction: 'in',
      receivedAt: new Date('2026-12-15T04:00:00Z'),
    });
    at('2026-12-18T05:00:00Z');
    await scan();
    expect(deps.enqueued).toHaveLength(0);
  });

  it('records the exhausted sequence once and rescored the lead', async () => {
    const { lead } = await contacted('US', '2026-12-17T16:00:00Z', [
      { n: 1, sentAt: '2026-12-23T16:00:00Z' },
      { n: 2, sentAt: '2027-01-04T16:00:00Z' },
    ]);
    at('2027-01-08T16:00:00Z');
    await scan();
    expect(deps.enqueued).toHaveLength(0);
    at('2027-01-11T16:00:00Z');
    await scan();
    await scan();
    const rows = (await deps.db.select().from(activity).where(eq(activity.leadId, lead.id))).filter(
      (a) => a.type === 'sequence.exhausted',
    );
    expect(rows).toHaveLength(1);
    expect(deps.enqueued).toEqual([
      {
        queue: 'score',
        name: 'lead',
        data: { leadId: lead.id, trigger: 'sequence_exhausted' },
        opts: undefined,
      },
    ]);
  });

  it('queues a reply draft when a not-now date arrives and clears it', async () => {
    const { company, lead } = await insertCompanyLead(deps.db, 'US', {
      lead: { stage: 'replied' },
    });
    const contact = await insertContact(deps.db, { companyId: company.id });
    const inbound = await insertMessage(deps.db, {
      leadId: lead.id,
      contactId: contact.id,
      direction: 'in',
      classification: { intent: 'not_now' },
    });
    at('2027-01-04T15:00:00Z');
    await deps.db
      .update(leadTable)
      .set({ nextActionAt: new Date('2027-01-03T00:00:00Z') })
      .where(eq(leadTable.id, lead.id));
    await scan();
    expect(deps.enqueued).toEqual([
      {
        queue: 'draft',
        name: 'create',
        data: {
          leadId: lead.id,
          kind: 'reply',
          reason: 'not_now_date',
          inReplyToMessageId: inbound.id,
        },
        opts: { jobId: `draft.notnow.${lead.id}.20270104` },
      },
    ]);
    const [row] = await deps.db.select().from(leadTable).where(eq(leadTable.id, lead.id));
    expect(row!.nextActionAt).toBeNull();
    void draftTable;
  });
});
