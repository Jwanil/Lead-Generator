import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { insertCompanyLead } from '@leadgen/db/testing';
import { signIn } from './helpers/auth';
import { closeE2eDb, e2eDb, resetE2eState } from './helpers/db';
import { messages } from './helpers/messages';

const E = messages.Export;

test.beforeAll(async () => {
  await resetE2eState();
  const db = e2eDb();
  await insertCompanyLead(db, 'IN', {
    company: { name: 'स्माइल डेंटल क्लिनिक', nameSource: 'manual', city: 'Pune' },
    lead: { grade: 'A', conversionScore: 90 },
  });
  await insertCompanyLead(db, 'US', {
    company: { name: 'Austin Plumbing Co', nameSource: 'manual', city: 'Austin' },
    lead: { grade: 'C', conversionScore: 30 },
  });
  await insertCompanyLead(db, 'US', {
    company: { name: 'Dallas Roofing Co', nameSource: 'manual', city: 'Dallas' },
    lead: { grade: 'B', conversionScore: 60 },
  });
});
test.afterAll(closeE2eDb);

async function exportFrom(page: Page, format: string, password?: string) {
  await page.goto('/leads');
  await page.getByRole('button', { name: E.button }).click();
  const dialog = page.getByRole('dialog', { name: E.title });
  await dialog.getByLabel(E.format.label).selectOption(format);
  if (password) await dialog.getByLabel(E.password).fill(password);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: E.submit }).click();
  return download;
}

test('exports CSV with a BOM and header row', async ({ page }) => {
  await signIn(page);
  const d = await exportFrom(page, 'csv');
  expect(d.suggestedFilename()).toMatch(/^leadgen-leads-\d{8}-\d{6}\.csv$/);
  const buf = readFileSync((await d.path())!);
  expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = buf.toString('utf8');
  expect(text).toContain('Grade,Conversion score');
  expect(text).toContain('स्माइल डेंटल क्लिनिक');
});

test('exports Excel', async ({ page }) => {
  await signIn(page);
  const d = await exportFrom(page, 'xlsx');
  expect(d.suggestedFilename()).toMatch(/\.xlsx$/);
  expect([...readFileSync((await d.path())!).subarray(0, 2)]).toEqual([0x50, 0x4b]);
});

test('a password gives an encrypted .zip', async ({ page }) => {
  await signIn(page);
  const d = await exportFrom(page, 'csv', 'correct horse');
  expect(d.suggestedFilename()).toMatch(/\.zip$/);
  expect(readFileSync((await d.path())!).readUInt32LE(0)).toBe(0x04034b50);
});

test('the HTML export searches and sorts offline', async ({ page, context }) => {
  await signIn(page);
  const d = await exportFrom(page, 'html');
  const html = readFileSync((await d.path())!, 'utf8');

  const viewer = await context.newPage();
  await context.setOffline(true);
  await viewer.setContent(html);
  const rows = viewer.locator('#leads tbody tr:visible');
  await expect(rows).toHaveCount(3);

  await viewer.getByRole('searchbox').fill('Austin');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Austin Plumbing Co');

  await viewer.getByRole('searchbox').fill('');
  await expect(rows).toHaveCount(3);
  const gradeHeader = viewer.locator('#leads th', { hasText: 'Grade' });
  await gradeHeader.click(); // ascending: lowest grade first
  await expect(rows.first()).toContainText('Austin Plumbing Co');
  await gradeHeader.click();
  await expect(rows.first()).toContainText('स्माइल डेंटल क्लिनिक');
  await context.setOffline(false);
});
