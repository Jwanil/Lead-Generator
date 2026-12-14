import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { audit, needSignal, scoreEvent } from '@leadgen/db';
import { insertCompanyLead } from '@leadgen/db/testing';
import { E2E_DATA_DIR } from './constants';
import { signIn } from './helpers/auth';
import { closeE2eDb, e2eDb, resetE2eState } from './helpers/db';
import { messages } from './helpers/messages';

test.beforeAll(resetE2eState);

test.afterAll(closeE2eDb);

test('lead detail shows the grade, needs and Google Maps attribution, and a note lands in the timeline', async ({
  page,
}) => {
  const db = e2eDb();
  const { lead, company } = await insertCompanyLead(db, 'IN', {
    // A place id the fake Places client knows, so the live panel has content.
    company: { placeId: 'FAKE_IN_001' },
    lead: { grade: 'A', fitScore: 72, conversionScore: 81, needsStatus: 'found' },
  });
  await db.insert(needSignal).values({
    leadId: lead.id,
    service: 'website_redesign',
    evidence: 'The site is not mobile friendly <b>not bold</b>',
    confidence: 0.85,
    source: 'rule',
  });
  await db.insert(scoreEvent).values({
    leadId: lead.id,
    fit: 72,
    conversion: 81,
    grade: 'A',
    trigger: 'needs_analyzed',
  });
  const key = `screenshots/${company.id}/20261214.png`;
  await mkdir(join(E2E_DATA_DIR, 'screenshots', company.id), { recursive: true });
  // 1x1 transparent PNG
  await writeFile(
    join(E2E_DATA_DIR, key),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  await db.insert(audit).values({
    companyId: company.id,
    url: company.websiteUrl!,
    screenshotKey: key,
    raw: {
      summary: {
        status: 'ok',
        https: true,
        certValid: true,
        mobileOk: false,
        lighthouse: null,
        copyrightYear: 2014,
        tech: [],
        oldStack: false,
        widgets: {
          booking: false,
          scheduling: false,
          quoteForm: false,
          chat: false,
          ecommerce: false,
          whatsapp: false,
        },
        payments: { upi: false, razorpay: false, stripe: false, paypal: false, other: false },
        catalogue: false,
        forms: { html: 0, pdf: 0 },
        contact: { emails: [], contactFormUrl: null, phoneOnly: false, whatsappOnly: false },
        agencyCredit: null,
        siteLanguage: 'en',
      },
    },
  });

  await signIn(page);
  await page.goto(`/leads/${lead.id}`);

  const t = messages.LeadDetail;
  await expect(page.getByRole('heading', { name: company.name, level: 1 })).toBeVisible();
  await expect(page.getByLabel(messages.Common.grade.A, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(t.service.website_redesign, { exact: true })).toBeVisible();
  // Crawled evidence is text, never markup.
  await expect(page.getByText('<b>not bold</b>', { exact: false })).toBeVisible();
  await expect(page.getByTestId('google-attribution').first()).toHaveText(
    messages.Common.attribution,
  );
  await expect(page.getByText('Fake Smile Dental Clinic')).toBeVisible();
  await expect(page.getByRole('img', { name: t.audit.screenshot })).toBeVisible();

  const note = 'Spoke to the front desk, call back Monday';
  await page.getByLabel(t.actions.note, { exact: true }).fill(note);
  await page.getByRole('button', { name: t.actions.addNote }).click();
  await expect(page.getByTestId('timeline').getByText(note)).toBeVisible();
});
