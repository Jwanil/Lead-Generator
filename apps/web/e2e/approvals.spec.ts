import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { approvalHash } from '@leadgen/core/compliance';
import {
  company as companyTable,
  draft as draftTable,
  lead as leadTable,
  needSignal,
} from '@leadgen/db';
import {
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertUser,
  TEST_COMPANY_DETAILS,
  type Preset,
} from '@leadgen/db/testing';
// Only these helpers: the barrel also loads integration fixtures Playwright cannot import.
import { signIn } from './helpers/auth';
import { closeE2eDb, e2eDb } from './helpers/db';
import { messages } from './helpers/messages';

const A = messages.Approvals;
const common = messages.Common;

test.afterAll(async () => {
  await closeE2eDb();
});

/** A company, lead, contact, need and pending draft with evidence (fake business only). */
async function pendingDraft(
  market: Preset,
  o: { stage?: 'new' | 'approved_to_contact'; status?: 'pending_approval' | 'sending' } = {},
) {
  const db = e2eDb();
  const tag = randomUUID().slice(0, 8);
  const { company, lead } = await insertCompanyLead(db, market, {
    campaign: true,
    company: {
      placeId: `FAKE_${market}_E2E_${tag}`,
      name: market === 'IN' ? `Sample Dental Care ${tag}` : `Sample Plumbing ${tag}`,
      nameSource: 'website',
    },
    lead: { stage: o.stage ?? 'new', grade: 'A' },
  });
  const contact = await insertContact(db, {
    companyId: company.id,
    email: `info-${tag}@${company.domain}`,
    emailSourceUrl: `https://${company.domain}/contact`,
  });
  const fact = `No online booking on ${company.domain}`;
  await db.insert(needSignal).values({
    leadId: lead.id,
    service: 'booking',
    evidence: fact,
    confidence: 0.8,
    source: 'rule',
    ruleKey: 'no_booking',
  });
  const d = await insertDraft(db, {
    leadId: lead.id,
    contactId: contact.id,
    status: o.status ?? 'pending_approval',
    evidence: { facts: [{ id: 'F1', text: fact }], offer: 'booking' },
  });
  return { company, lead, contact, draft: d, fact };
}

test('a pending IN draft shows evidence and the footer preview; edit, approve, and it leaves the queue', async ({
  page,
}) => {
  const s = await pendingDraft('IN');
  await signIn(page);
  await page.goto('/approvals');
  await expect(page.getByRole('heading', { name: A.title, level: 1 })).toBeVisible();

  const item = page.getByTestId('approval-item').filter({ hasText: s.company.name });
  await expect(item).toHaveCount(1);
  await item.getByRole('button').click();

  await expect(page.getByTestId('cited-facts')).toContainText(s.fact);
  const preview = page.getByTestId('email-preview');
  await expect(preview).toContainText(`Grievance contact: ${TEST_COMPANY_DETAILS.grievanceEmail}`);
  await expect(preview).toContainText(`We found ${s.contact.email} published on`);
  await expect(preview).toContainText('<mailto:unsubscribe-in@example.com?subject=unsubscribe>');
  await expect(preview).toContainText("Reply 'unsubscribe' and we will not contact you again.");

  const subject = 'Online booking for your clinic';
  await page.getByLabel(A.editor.subject).fill(subject);
  await expect(page.getByTestId('changed-marker')).toHaveText(A.editor.changed);
  await expect(preview).toContainText(subject);

  await page.getByRole('button', { name: A.actions.approve, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: A.actions.approved })).toBeVisible();
  await expect(item).toHaveCount(0);

  const [d] = await e2eDb().select().from(draftTable).where(eq(draftTable.id, s.draft.id));
  expect(d).toMatchObject({
    status: 'approved',
    subject,
    originalSubject: s.draft.subject,
    approvedHash: approvalHash(subject, s.draft.body),
  });
  const [l] = await e2eDb().select().from(leadTable).where(eq(leadTable.id, s.lead.id));
  expect(l!.stage).toBe('approved_to_contact');
});

test('a US draft with a placeholder is refused with the problem listed', async ({ page }) => {
  const s = await pendingDraft('US');
  await signIn(page);
  await page.goto('/approvals');
  const item = page.getByTestId('approval-item').filter({ hasText: s.company.name });
  await item.getByRole('button').click();
  await page.getByLabel(A.editor.body).fill('Hello [first name], we build booking pages.');
  await page.getByRole('button', { name: A.actions.approve, exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: A.errors.invalid })).toBeVisible();
  await expect(item).toHaveCount(1);
  const [d] = await e2eDb().select().from(draftTable).where(eq(draftTable.id, s.draft.id));
  expect(d!.status).toBe('pending_approval');
});

test('admin resolves sends in an unknown state: mark as sent, or not sent and retry', async ({
  page,
}) => {
  const db = e2eDb();
  const reviewer = await insertUser(db, 'reviewer');
  const stuck = async (market: Preset) => {
    const s = await pendingDraft(market, { stage: 'approved_to_contact', status: 'sending' });
    await db
      .update(draftTable)
      .set({
        reviewerUserId: reviewer.id,
        approvedAt: new Date(Date.now() - 30 * 60_000),
        approvedHash: approvalHash(s.draft.subject, s.draft.body),
        updatedAt: new Date(Date.now() - 20 * 60_000),
      })
      .where(eq(draftTable.id, s.draft.id));
    return s;
  };
  const sent = await stuck('IN');
  await db
    .update(companyTable)
    .set({ nameSource: 'places' })
    .where(eq(companyTable.id, sent.company.id));
  const notSent = await stuck('US');

  await signIn(page);
  await page.goto('/approvals');
  await expect(page.getByRole('heading', { name: A.stuck.title })).toBeVisible();
  await expect(page.getByText(A.stuck.hint)).toBeVisible();

  const sentRow = page.getByTestId('stuck-send').filter({ hasText: sent.company.name });
  // Hard rule 3: a Places-sourced name carries Google attribution; a website-sourced one does not.
  await expect(sentRow.getByTestId('google-attribution')).toHaveText(common.attribution);
  await expect(
    page
      .getByTestId('stuck-send')
      .filter({ hasText: notSent.company.name })
      .getByTestId('google-attribution'),
  ).toHaveCount(0);
  await sentRow.getByRole('button', { name: A.stuck.markSent }).click();
  await expect(page.getByRole('status').filter({ hasText: A.stuck.markedSent })).toBeVisible();
  await expect(sentRow).toHaveCount(0);

  const retryRow = page.getByTestId('stuck-send').filter({ hasText: notSent.company.name });
  await retryRow.getByRole('button', { name: A.stuck.retry }).click();
  await expect(page.getByRole('status').filter({ hasText: A.stuck.returned })).toBeVisible();
  await expect(retryRow).toHaveCount(0);

  const status = async (id: string) =>
    (await db.select().from(draftTable).where(eq(draftTable.id, id)))[0]!.status;
  expect(await status(sent.draft.id)).toBe('sent');
  expect(await status(notSent.draft.id)).toBe('approved');
  const [l] = await db.select().from(leadTable).where(eq(leadTable.id, sent.lead.id));
  expect(l!.stage).toBe('contacted');
});
