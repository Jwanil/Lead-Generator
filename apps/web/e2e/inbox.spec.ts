import { expect, test } from '@playwright/test';
import { insertCompanyLead, insertMessage } from '@leadgen/db/testing';
import { closeE2eDb, e2eDb, resetE2eState } from './helpers/db';
import { signIn } from './helpers/auth';
import { messages } from './helpers/messages';

const t = messages.Inbox;

test.beforeAll(resetE2eState);

test.afterAll(async () => {
  await closeE2eDb();
});

test('classified IN and US replies show intent chips; the Hindi one shows the non-English banner', async ({
  page,
}) => {
  const db = e2eDb();
  const us = await insertCompanyLead(db, 'US', { lead: { stage: 'replied' } });
  await insertMessage(db, {
    leadId: us.lead.id,
    direction: 'in',
    subject: 'Re: A quick idea for your website',
    bodyText: 'Yes, interested. What would it cost? <b>bold</b>',
    classification: {
      intent: 'interested',
      sentiment: 'positive',
      asks: { price: true, timeline: false, scope: false },
      objections: [],
      wants_whatsapp: false,
      language: 'en',
      non_english: false,
    },
  });
  const inn = await insertCompanyLead(db, 'IN', { lead: { stage: 'replied' } });
  await insertMessage(db, {
    leadId: inn.lead.id,
    direction: 'in',
    subject: 'Re: आपकी वेबसाइट के लिए एक विचार',
    bodyText: 'धन्यवाद, कृपया कीमत बताएं',
    detectedLanguage: 'hin',
    nonEnglish: true,
    classification: {
      intent: 'question',
      sentiment: 'neutral',
      asks: { price: true, timeline: false, scope: false },
      objections: [],
      wants_whatsapp: false,
      language: 'hin',
      non_english: true,
    },
  });

  await signIn(page);
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { name: t.title })).toBeVisible();

  const list = page.getByRole('region', { name: t.title });
  await expect(list.getByText(t.intent.interested, { exact: true })).toBeVisible();
  await expect(list.getByText(t.intent.question, { exact: true })).toBeVisible();
  await expect(list.getByText(t.asks.price).first()).toBeVisible();

  await list.getByRole('button', { name: /धन्यवाद/ }).click();
  await expect(page.getByRole('note')).toHaveText(t.nonEnglishBanner);

  // Untrusted HTML is shown as text.
  await list.getByRole('button', { name: /bold/ }).click();
  await expect(page.getByText('<b>bold</b>', { exact: false }).first()).toBeVisible();

  await page.getByRole('tab', { name: t.filters.non_english }).click();
  await expect(list.getByRole('button', { name: /धन्यवाद/ })).toBeVisible();
  await expect(list.getByText(t.intent.interested, { exact: true })).toHaveCount(0);
});
