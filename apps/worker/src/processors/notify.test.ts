import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activity, lead } from '@leadgen/db';
import { insertCompanyLead, insertMessage, resetData } from '@leadgen/db/testing';
import type { Notification, Notifier } from '@leadgen/integrations/notify';
import { createTestWorkerDeps, runJob, type TestWorkerDeps } from '../testing';
import { createNotifyProcessor } from './notify';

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

describe('notify', () => {
  it('Places-named lead: city label, no body, dashboard url, notification.sent once', async () => {
    const { lead: l } = await insertCompanyLead(deps.db, 'US', {
      lead: { stage: 'replied', grade: 'A', conversionScore: 84 },
    });
    const m = await insertMessage(deps.db, {
      leadId: l.id,
      direction: 'in',
      bodyText: 'SECRET BODY owner@private.example',
      classification: { intent: 'interested' },
    });
    const run = () =>
      runJob(createNotifyProcessor(deps), 'a-grade-reply', { leadId: l.id, messageId: m.id });
    await run();
    await run();
    expect(sent).toHaveLength(1);
    const n = sent[0]!;
    expect(n.title).toBe('A-grade reply: Lead in Austin');
    expect(JSON.stringify(n)).not.toMatch(/@|SECRET/);
    expect(n.url).toBe(`http://127.0.0.1:3000/leads/${l.id}`);
    const a = await deps.db.select().from(activity).where(eq(activity.leadId, l.id));
    expect(a.filter((x) => x.type === 'notification.sent')).toHaveLength(1);
    await deps.db.select().from(lead);
  });

  it('manual-named lead uses the company name', async () => {
    const { lead: l, company } = await insertCompanyLead(deps.db, 'IN', {
      company: { nameSource: 'manual' },
      lead: { grade: 'A' },
    });
    const m = await insertMessage(deps.db, { leadId: l.id, direction: 'in' });
    await runJob(createNotifyProcessor(deps), 'a-grade-reply', { leadId: l.id, messageId: m.id });
    expect(sent[0]!.title).toBe(`A-grade reply: ${company.name}`);
  });
});
