import { expect, type Page } from '@playwright/test';
import { E2E_EMAIL, E2E_PASSWORD } from '../constants';
import { messages } from './messages';

/** Signs in as the e2e admin and waits for the Overview. */
export async function signIn(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel(messages.SignIn.email).fill(E2E_EMAIL);
  await page.getByLabel(messages.SignIn.password).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: messages.SignIn.submit }).click();
  await expect(page).toHaveURL(/\/$/);
}
