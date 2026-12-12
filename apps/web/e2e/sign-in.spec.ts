import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { E2E_EMAIL, E2E_PASSWORD } from './constants';

// Visible copy comes from the same messages file the app renders, so copy edits do not break this test.
const messages = JSON.parse(
  readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8'),
) as {
  SignIn: { title: string; email: string; password: string; submit: string; error: string };
  Nav: { signOut: string; system: string };
  Overview: { title: string; emptyTitle: string; emptyBody: string };
  System: { title: string };
};

test('unauthenticated visit to / redirects to the sign-in page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole('heading', { name: messages.SignIn.title })).toBeVisible();
});

test('wrong password shows the error and stays on sign-in', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByLabel(messages.SignIn.email).fill(E2E_EMAIL);
  await page.getByLabel(messages.SignIn.password).fill('definitely-the-wrong-password');
  await page.getByRole('button', { name: messages.SignIn.submit }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(messages.SignIn.error);
  await expect(page).toHaveURL(/\/sign-in/);
});

test('staff can sign in, see the empty Overview, open System health and sign out', async ({
  page,
}) => {
  await page.goto('/sign-in');
  await page.getByLabel(messages.SignIn.email).fill(E2E_EMAIL);
  await page.getByLabel(messages.SignIn.password).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: messages.SignIn.submit }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: messages.Overview.title })).toBeVisible();
  await expect(page.getByText(messages.Overview.emptyTitle, { exact: true })).toBeVisible();
  await expect(page.getByText(messages.Overview.emptyBody, { exact: true })).toBeVisible();

  await page.goto('/system');
  await expect(page.getByRole('heading', { name: messages.System.title })).toBeVisible();

  await page.getByRole('button', { name: messages.Nav.signOut }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  // The session cookie must be gone, not just the page changed, before we probe a protected route.
  await expect
    .poll(async () =>
      (await page.context().cookies()).some((c) => c.name.endsWith('session-token')),
    )
    .toBe(false);
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in/);
});
