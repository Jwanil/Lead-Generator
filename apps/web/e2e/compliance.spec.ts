import { expect, test } from '@playwright/test';
import { signIn } from './helpers/auth';
import { messages } from './helpers/messages';
import { resetE2eState } from './helpers/db';

test.beforeAll(resetE2eState);

const t = messages.Compliance;

test('admin adds a suppression and sees it listed, with no way to remove it', async ({ page }) => {
  await signIn(page);
  await page.goto('/compliance');
  await expect(page.getByRole('heading', { name: t.title })).toBeVisible();

  const email = `Owner-${Date.now()}@Clinic.Example`;
  await page.getByLabel(t.suppressions.addEmail).fill(email);
  await page.getByRole('button', { name: t.suppressions.add }).click();

  await page.getByLabel(t.suppressions.search).fill(email.toLowerCase());
  const row = page.getByRole('row').filter({ hasText: email.toLowerCase() });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(t.suppressions.reasons.manual);
  // Suppression is permanent: the row offers no controls.
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('admin engages and releases the kill switch through the confirmation dialog', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/compliance');
  const status = page.getByRole('status').filter({ hasText: t.killSwitch.stateOff });
  await expect(status).toBeVisible();

  await page.getByRole('button', { name: t.killSwitch.engage }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(t.killSwitch.confirmEngageTitle)).toBeVisible();
  await dialog.getByRole('button', { name: t.killSwitch.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: t.killSwitch.stateOn })).toBeVisible();

  await page.getByRole('button', { name: t.killSwitch.release }).click();
  await expect(dialog.getByText(t.killSwitch.confirmReleaseTitle)).toBeVisible();
  await dialog.getByRole('button', { name: t.killSwitch.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: t.killSwitch.stateOff })).toBeVisible();
});
