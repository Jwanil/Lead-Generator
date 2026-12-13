import { expect, test } from '@playwright/test';
import { STARTER_CAMPAIGNS } from '@leadgen/core/campaigns';
import { signIn } from './helpers/auth';
import { messages } from './helpers/messages';
import { resetE2eState } from './helpers/db';

test.beforeAll(resetE2eState);

const m = messages.Campaigns;
const us = STARTER_CAMPAIGNS.find((c) => c.country === 'US')!;

test('create the US starter template campaign, see it as Draft, run discovery', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/campaigns');
  await expect(page.getByRole('heading', { name: m.title })).toBeVisible();

  await page.getByRole('button', { name: m.new }).click();
  await page.getByLabel(m.form.template).selectOption({ label: us.name });
  await expect(page.getByLabel(m.form.name)).toHaveValue(us.name);
  await page.getByRole('button', { name: m.form.submit }).click();

  const row = page.getByRole('row').filter({ hasText: us.name });
  await expect(row).toBeVisible();
  await expect(row.getByText(m.status.draft, { exact: true })).toBeVisible();

  await row.getByRole('button', { name: m.actions.runDiscovery }).click();
  await expect(page.getByRole('status')).toHaveText(m.discoveryQueued);
});
