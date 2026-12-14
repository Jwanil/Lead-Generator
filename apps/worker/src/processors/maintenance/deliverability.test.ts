import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mailbox } from '@leadgen/db';
import { insertCompanyLead, insertMessage, resetData } from '@leadgen/db/testing';
import type { Notification, Notifier } from '@leadgen/integrations/notify';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../../testing';
import { createDeliverabilityHandler } from './deliverability';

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

const daysAgo = (n: number) => new Date(deps.now().getTime() - n * 86_400_000);
const run = () => runJob(createDeliverabilityHandler(deps), 'deliverability', {});
const box = async (id: string) =>
  (await deps.db.select().from(mailbox).where(eq(mailbox.id, id)))[0]!;

async function seed(
  preset: 'IN' | 'US',
  n: { sends: number; bounces?: number; complaints?: number },
) {
  const mailboxId = preset === 'US' ? 'us' : 'in';
  const { lead } = await insertCompanyLead(deps.db, preset);
  for (let i = 0; i < n.sends; i++)
    await insertMessage(deps.db, {
      leadId: lead.id,
      direction: 'out',
      mailboxId,
      sentAt: daysAgo(2),
    });
  for (let i = 0; i < (n.bounces ?? 0); i++)
    await insertMessage(deps.db, {
      leadId: lead.id,
      direction: 'in',
      mailboxId,
      isBounce: true,
      bounceType: 'hard',
      receivedAt: daysAgo(1),
    });
  for (let i = 0; i < (n.complaints ?? 0); i++)
    await insertMessage(deps.db, {
      leadId: lead.id,
      direction: 'in',
      mailboxId,
      isComplaint: true,
      receivedAt: daysAgo(1),
    });
}

describe('deliverability', () => {
  it('pauses us at 5.0% hard bounces with the reason and one notification', async () => {
    await seed('US', { sends: 40, bounces: 2 });
    await run();
    const us = await box('us');
    expect(us.paused).toBe(true);
    expect(us.pausedReason).toBe('Paused automatically: bounce rate 5.0% over 7 days');
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).not.toMatch(/@/);
    await run();
    expect(sent).toHaveLength(1);
    expect((await box('in')).paused).toBe(false);
  });

  it('does not pause below the minimum of 20 sends', async () => {
    await seed('US', { sends: 19, bounces: 5 });
    await run();
    expect((await box('us')).paused).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it('pauses one complaint in 300 sends (0.33%)', async () => {
    await seed('IN', { sends: 300, complaints: 1 });
    await run();
    const inbox = await box('in');
    expect(inbox.paused).toBe(true);
    expect(inbox.pausedReason).toBe('Paused automatically: complaint rate 0.33% over 7 days');
  });

  it('warns once per mailbox per day at 2.5% bounces, without pausing', async () => {
    await seed('US', { sends: 40, bounces: 1 });
    await run();
    await run();
    expect((await box('us')).paused).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.title).toMatch(/warning/i);
    deps.now = () => new Date('2026-12-15T05:30:00Z');
    await run();
    expect(sent).toHaveLength(2);
  });

  it('is quiet for healthy mailboxes', async () => {
    await seed('IN', { sends: 50, bounces: 0 });
    await run();
    expect(sent).toHaveLength(0);
    expect((await box('in')).paused).toBe(false);
  });
});
