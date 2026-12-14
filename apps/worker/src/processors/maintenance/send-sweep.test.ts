import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approvalHash } from '@leadgen/core/compliance';
import { activity, appSetting, campaign, draft, mailbox } from '@leadgen/db';
import {
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertUser,
  resetData,
  reviewPolicies,
  type Preset,
} from '@leadgen/db/testing';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../../testing';
import { createSendProcessor } from '../send';
import { createSendSweepHandler } from './send-sweep';

let deps: TestWorkerDeps;
beforeEach(async () => {
  deps = await createTestWorkerDeps();
  await resetData(deps.db);
});
afterEach(() => deps.close());

/** Monday 2026-12-14 inside both send windows. */
const IN_WINDOW: Record<Preset, Date> = {
  IN: new Date('2026-12-14T05:30:00Z'),
  US: new Date('2026-12-14T16:00:00Z'),
};
const SUBJECT = 'A quick idea for your website';
const BODY = 'Hello,\n\nWe build simple booking pages.\n\nWould a short call help?';

async function approvedDraft(market: Preset, status: 'approved' | 'sending' = 'approved') {
  const admin = await insertUser(deps.db, 'admin');
  await reviewPolicies(deps.db, admin.id);
  const reviewer = await insertUser(deps.db, 'reviewer');
  const {
    company,
    lead,
    campaign: c,
  } = await insertCompanyLead(deps.db, market, {
    campaign: true,
    lead: { stage: 'approved_to_contact' },
  });
  const contact = await insertContact(deps.db, {
    companyId: company.id,
    email: `info-${randomUUID().slice(0, 8)}@${company.domain}`,
    emailSourceUrl: `https://${company.domain}/contact`,
  });
  const d = await insertDraft(deps.db, {
    leadId: lead.id,
    contactId: contact.id,
    subject: SUBJECT,
    body: BODY,
    status,
    reviewerUserId: reviewer.id,
    approvedAt: new Date('2026-12-13T05:30:00Z'),
    approvedHash: approvalHash(SUBJECT, BODY),
  });
  return { lead, draft: d, campaign: c! };
}

const sweep = (trigger?: 'kill_switch_off' | 'mailbox_unpaused' | 'campaign_resumed') =>
  runJob(createSendSweepHandler(deps), 'send-sweep', trigger ? { trigger } : {});
const send = (draftId: string) => runJob(createSendProcessor(deps), 'draft', { draftId });
const sendJobs = () => deps.enqueued.filter((j) => j.queue === 'send');
const status = async (id: string) =>
  (await deps.db.select({ s: draft.status }).from(draft).where(eq(draft.id, id)))[0]!.s;
const killSwitch = (engaged: boolean) =>
  deps.db.update(appSetting).set({ value: { engaged } }).where(eq(appSetting.key, 'kill_switch'));

async function outboxCount(): Promise<number> {
  const root = join(deps.tmpDir, 'fake-outbox');
  if (!existsSync(root)) return 0;
  let n = 0;
  for (const mb of await readdir(root)) n += (await readdir(join(root, mb))).length;
  return n;
}

describe.each(['IN', 'US'] as const)('send sweep (%s)', (market) => {
  beforeEach(() => {
    deps.now = () => IN_WINDOW[market];
  });

  it('kill switch on at approval, then off: the sweep re-enqueues and the send goes out through the gate', async () => {
    const s = await approvedDraft(market);
    await killSwitch(true);
    await send(s.draft.id);
    expect(await status(s.draft.id)).toBe('approved');
    expect(await outboxCount()).toBe(0);
    const blocked = await deps.db
      .select()
      .from(activity)
      .where(and(eq(activity.leadId, s.lead.id), eq(activity.type, 'send.blocked')));
    expect(blocked[0]?.payload).toMatchObject({ reasons: ['kill_switch'] });

    // While the switch is still on the sweep re-enqueues, and the gate blocks again.
    await sweep();
    expect(sendJobs()).toHaveLength(1);
    await send(s.draft.id);
    expect(await outboxCount()).toBe(0);

    await killSwitch(false);
    deps.now = () => new Date(IN_WINDOW[market].getTime() + 120_000);
    await sweep('kill_switch_off');
    const jobs = sendJobs();
    expect(jobs).toHaveLength(2);
    const stamp = (d: Date) => d.toISOString().slice(0, 16).replace(/[-T:]/g, '');
    expect(jobs[1]).toMatchObject({
      name: 'draft',
      data: { draftId: s.draft.id },
      opts: { jobId: `send.${s.draft.id}.sweep${stamp(deps.now())}` },
    });
    await send(s.draft.id);
    expect(await status(s.draft.id)).toBe('sent');
    expect(await outboxCount()).toBe(1);

    // A sent draft is not swept again.
    deps.now = () => new Date(IN_WINDOW[market].getTime() + 3_600_000);
    await sweep();
    expect(sendJobs()).toHaveLength(2);
  });

  it('a paused mailbox or campaign strands nothing once lifted', async () => {
    const s = await approvedDraft(market);
    const box = market === 'IN' ? 'in' : 'us';
    await deps.db.update(mailbox).set({ paused: true }).where(eq(mailbox.id, box));
    await deps.db.update(campaign).set({ status: 'paused' }).where(eq(campaign.id, s.campaign.id));
    await send(s.draft.id);
    expect(await status(s.draft.id)).toBe('approved');
    await deps.db.update(mailbox).set({ paused: false }).where(eq(mailbox.id, box));
    await deps.db.update(campaign).set({ status: 'active' }).where(eq(campaign.id, s.campaign.id));
    await sweep('campaign_resumed');
    expect(sendJobs()).toHaveLength(1);
    await send(s.draft.id);
    expect(await status(s.draft.id)).toBe('sent');
  });

  it('never touches drafts in sending', async () => {
    const s = await approvedDraft(market, 'sending');
    await sweep();
    expect(sendJobs()).toHaveLength(0);
    expect(await status(s.draft.id)).toBe('sending');
  });

  it('skips drafts that already have a pending send job', async () => {
    const s = await approvedDraft(market);
    deps.pendingSendDraftIds = async () => new Set([s.draft.id]);
    await sweep();
    expect(sendJobs()).toHaveLength(0);
  });

  it('skips drafts last blocked for a reason only a new approval clears', async () => {
    const s = await approvedDraft(market);
    await deps.db
      .update(draft)
      .set({ body: `${BODY}\n\nP.S. edited after approval.` })
      .where(eq(draft.id, s.draft.id));
    await send(s.draft.id);
    await sweep();
    expect(sendJobs()).toHaveLength(0);
  });

  it('dedupes within a minute and is accepted again in a later sweep', async () => {
    const s = await approvedDraft(market);
    await killSwitch(true);
    await sweep();
    await sweep();
    expect(sendJobs()).toHaveLength(1);
    deps.now = () => new Date(IN_WINDOW[market].getTime() + 3_600_000);
    await sweep();
    expect(sendJobs().map((j) => j.opts?.jobId)).toHaveLength(2);
    expect(new Set(sendJobs().map((j) => j.opts?.jobId)).size).toBe(2);
    expect(await status(s.draft.id)).toBe('approved');
  });
});
