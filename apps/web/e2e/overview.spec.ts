import { sql } from 'drizzle-orm';
import { expect, test } from '@playwright/test';
import { insertCompanyLead, insertMessage } from '@leadgen/db/testing';
import { signIn } from './helpers/auth';
import { closeE2eDb, e2eDb } from './helpers/db';
import { messages } from './helpers/messages';

const t = messages.Overview;

test.afterAll(async () => {
  // Leave the shared e2e database as other specs expect it: no leads.
  const db = e2eDb();
  await db.execute(sql`DELETE FROM company`);
  await db.execute(sql`DELETE FROM campaign`);
  await db.execute(sql`DELETE FROM api_usage`);
  await closeE2eDb();
});

test('KPI tiles follow the market switch (India 3 leads, US 1)', async ({ page }) => {
  const db = e2eDb();
  const a = await insertCompanyLead(db, 'IN', { campaign: true });
  await insertCompanyLead(db, 'IN', { lead: { campaignId: a.campaign!.id } });
  await insertCompanyLead(db, 'IN', { lead: { campaignId: a.campaign!.id } });
  await insertCompanyLead(db, 'US', { campaign: true });
  await insertMessage(db, { leadId: a.lead.id, direction: 'out', mailboxId: 'in' });
  await insertMessage(db, {
    leadId: a.lead.id,
    direction: 'in',
    mailboxId: 'in',
    classification: { intent: 'interested' },
  });

  await signIn(page);
  await expect(page.getByRole('heading', { name: t.title })).toBeVisible();
  const kpi = (key: string) => page.getByTestId(`kpi-${key}`).locator('dd');

  await page.getByRole('button', { name: t.market.IN, exact: true }).click();
  await expect(kpi('discovered')).toHaveText('3');
  await expect(kpi('contacted')).toHaveText('1');
  await expect(kpi('replied')).toHaveText('1');
  await expect(kpi('replyRate')).toHaveText('100%');

  await page.getByRole('button', { name: t.market.US, exact: true }).click();
  await expect(kpi('discovered')).toHaveText('1');
  await expect(kpi('contacted')).toHaveText('0');
  await expect(kpi('replyRate')).toHaveText(t.kpi.none);

  await page.getByRole('button', { name: t.market.ALL, exact: true }).click();
  await expect(kpi('discovered')).toHaveText('4');
});
