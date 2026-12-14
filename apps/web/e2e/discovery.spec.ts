import { expect, test, type Page } from '@playwright/test';
import { appSetting } from '@leadgen/db';
import { signIn } from './helpers/auth';
import { closeE2eDb, e2eDb, resetE2eState } from './helpers/db';
import { messages } from './helpers/messages';
import { drainWorker } from './helpers/worker';

const m = messages.Campaigns;
const L = messages.Leads;
const D = messages.LeadDetail;

const CAMPAIGNS = {
  IN: {
    name: 'E2E Discovery Dental Ahmedabad',
    industry: 'dental clinics',
    city: 'Ahmedabad',
    region: 'Gujarat',
  },
  US: { name: 'E2E Discovery Plumbers Austin', industry: 'plumbers', city: 'Austin', region: 'TX' },
} as const;

test.describe.configure({ mode: 'serial' });

test.beforeAll(resetE2eState);
test.afterAll(closeE2eDb);

async function createCampaign(page: Page, country: 'IN' | 'US') {
  const c = CAMPAIGNS[country];
  await page.goto('/campaigns');
  await page.getByRole('button', { name: m.new }).click();
  await page.getByLabel(m.form.name).fill(c.name);
  await page.getByLabel(m.form.country).selectOption(country);
  await page.getByLabel(m.form.industries, { exact: true }).fill(c.industry);
  await page.getByLabel(m.form.industries, { exact: true }).press('Enter');
  await page.getByLabel(m.form.city).fill(c.city);
  await page.getByLabel(m.form.region).fill(c.region);
  await page.getByRole('button', { name: m.form.submit }).click();
  await expect(page.getByRole('row').filter({ hasText: c.name })).toBeVisible();
}

async function runDiscovery(page: Page, country: 'IN' | 'US') {
  const name = CAMPAIGNS[country].name;
  await page.goto('/campaigns');
  await page
    .getByRole('row')
    .filter({ hasText: name })
    .getByRole('button', { name: m.actions.runDiscovery })
    .click();
  await expect(page.getByRole('status')).toHaveText(m.discoveryQueued);
  drainWorker();
}

async function leadsFor(page: Page, country: 'IN' | 'US') {
  await page.goto(`/leads?country=${country}`);
  await expect(page.getByTestId('google-attribution').first()).toBeVisible();
  return page.getByRole('row').filter({ has: page.getByRole('link') });
}

async function expectLeadCount(page: Page, country: 'IN' | 'US', n: number) {
  const rows = await leadsFor(page, country);
  await expect(rows).toHaveCount(n);
  return rows;
}

for (const country of ['IN', 'US'] as const) {
  test(`${country}: discovery creates 6 graded leads with plain-English reasons`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await signIn(page);
    await createCampaign(page, country);
    const row = page.getByRole('row').filter({ hasText: CAMPAIGNS[country].name });
    await expect(row.getByText(m.status.draft, { exact: true })).toBeVisible();
    await runDiscovery(page, country);

    const rows = await expectLeadCount(page, country, 6);
    for (let i = 0; i < 6; i++) {
      await expect(
        rows
          .nth(i)
          .getByText(/^[ABCD]$/)
          .first(),
      ).toBeVisible();
    }

    await rows.first().getByRole('link').first().click();
    await expect(page).toHaveURL(/\/leads\//);
    await expect(page.getByRole('heading', { name: D.needs.title, exact: true })).toBeVisible();
    // Phase 2 "Done when": needs are listed, or "No clear need" is shown.
    await expect(
      page.getByText(D.needs.none).or(page.getByText(/Confidence \d+%/).first()),
    ).toBeVisible();
    const reasonsHeading = page.getByRole('heading', { name: D.score.reasons, exact: true });
    await expect(reasonsHeading).toBeVisible();
    const reasons = reasonsHeading.locator('xpath=following-sibling::ul[1]/li');
    expect(await reasons.count()).toBeGreaterThan(0);
    const texts = await reasons.allInnerTexts();
    for (const t of texts.slice(0, 3)) expect(t).not.toContain('_');
    await expect(page.getByTestId('google-attribution').first()).toBeVisible();

    if (country === 'US') {
      await expect(page.getByText('America/Chicago')).toBeVisible();
    }
  });
}

test('re-running discovery creates no new leads (IN and US)', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  for (const country of ['IN', 'US'] as const) {
    // The web dedupes discover jobs per minute; wait out the minute so the rerun really runs.
    await page.waitForTimeout(61_000 - (Date.now() % 60_000) + 500);
    await runDiscovery(page, country);
    await expectLeadCount(page, country, 6);
  }
});

test('a spent daily Places budget stops discovery and leaves leads alone', async ({ page }) => {
  test.setTimeout(240_000);
  const db = e2eDb();
  const value = {
    'google_places:searchText': { dailyUnits: 0, monthlyUnits: null, monthlyUsd: null },
  };
  await db
    .insert(appSetting)
    .values({ key: 'api_budgets', value })
    .onConflictDoUpdate({ target: appSetting.key, set: { value } });
  await signIn(page);
  await page.waitForTimeout(61_000 - (Date.now() % 60_000) + 500);
  await runDiscovery(page, 'IN');
  await page.goto('/campaigns');
  const row = page.getByRole('row').filter({ hasText: CAMPAIGNS.IN.name });
  await expect(row.getByText(m.stoppedBudget)).toBeVisible();
  await expectLeadCount(page, 'IN', 6);
  await expect(page.getByText(L.emptyTitle)).toHaveCount(0);
});
