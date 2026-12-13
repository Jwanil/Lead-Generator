import { expect, test } from '@playwright/test';
import { insertCompanyLead } from '@leadgen/db/testing';
import { signIn } from './helpers/auth';
import { closeE2eDb, e2eDb, resetE2eState } from './helpers/db';
import { messages } from './helpers/messages';

const NAMES = {
  inA: 'E2E Leads Dental A (IN)',
  inC: 'E2E Leads Dental C (IN)',
  usA: 'E2E Leads Plumbing A (US)',
  usC: 'E2E Leads Plumbing C (US)',
};

test.beforeAll(async () => {
  await resetE2eState();
  const db = e2eDb();
  const mk = (preset: 'IN' | 'US', name: string, grade: 'A' | 'C', conversion: number) =>
    insertCompanyLead(db, preset, {
      company: { name },
      lead: { grade, conversionScore: conversion },
    });
  await mk('IN', NAMES.inA, 'A', 90);
  await mk('IN', NAMES.inC, 'C', 40);
  await mk('US', NAMES.usA, 'A', 85);
  await mk('US', NAMES.usC, 'C', 35);
});

test.afterAll(async () => {
  await closeE2eDb();
});

test('grade and country filters live in the URL and survive a reload', async ({ page }) => {
  await signIn(page);
  await page.goto('/leads');
  const rowFor = (name: string) => page.getByRole('link', { name, exact: true });
  for (const name of Object.values(NAMES)) await expect(rowFor(name)).toBeVisible();

  const filters = page.getByRole('region', { name: messages.Leads.filters.label });
  await filters.getByRole('button', { name: messages.Common.grade.A, exact: true }).click();
  await expect(page).toHaveURL(/grade=A/);
  await expect(rowFor(NAMES.inC)).toHaveCount(0);
  await expect(rowFor(NAMES.inA)).toBeVisible();
  await expect(rowFor(NAMES.usA)).toBeVisible();

  await filters.getByRole('button', { name: messages.Leads.country.US, exact: true }).click();
  await expect(page).toHaveURL(/country=US/);
  await expect(page).toHaveURL(/grade=A/);
  await expect(rowFor(NAMES.inA)).toHaveCount(0);
  await expect(rowFor(NAMES.usA)).toBeVisible();
  await expect(rowFor(NAMES.usC)).toHaveCount(0);

  await page.reload();
  await expect(page).toHaveURL(/grade=A/);
  await expect(page).toHaveURL(/country=US/);
  await expect(rowFor(NAMES.usA)).toBeVisible();
  await expect(rowFor(NAMES.inA)).toHaveCount(0);
  await expect(rowFor(NAMES.usC)).toHaveCount(0);
  await expect(
    filters.getByRole('button', { name: messages.Leads.country.US, exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('google-attribution')).toBeVisible();
});
