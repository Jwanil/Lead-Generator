import { expect, test } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import { draft, findUserByEmail, lead as leadTable, message, scoreEvent } from '@leadgen/db';
import { seedContactedLead } from '@leadgen/db/testing';
import { E2E_EMAIL } from './constants';
import { signIn } from './helpers/auth';
import { dropBooking } from './helpers/calendar';
import { closeE2eDb, e2eDb, resetE2eState } from './helpers/db';
import { messages } from './helpers/messages';
import { dropInbound } from './helpers/mail';
import { enqueueJob } from './helpers/queue';
import { drainWorker } from './helpers/worker';

const inbox = messages.Inbox;
const common = messages.Common;
const approvals = messages.Approvals;

test.describe.configure({ mode: 'serial' });

let us: Awaited<ReturnType<typeof seedContactedLead>>;
let inn: Awaited<ReturnType<typeof seedContactedLead>>;

test.beforeAll(async () => {
  await resetE2eState();
  const db = e2eDb();
  const admin = await findUserByEmail(db, E2E_EMAIL);
  if (!admin) throw new Error('e2e admin missing');
  us = await seedContactedLead(db, 'US', {
    rfcMessageId: '<us1@outreach-us.example>',
    adminId: admin.id,
  });
  inn = await seedContactedLead(db, 'IN', {
    rfcMessageId: '<in1@outreach-in.example>',
    adminId: admin.id,
  });
  // Score both leads once so they start graded D (fit 60, conversion 48).
  await enqueueJob('score', 'lead', { leadId: us.leadId, trigger: 'manual' });
  await enqueueJob('score', 'lead', { leadId: inn.leadId, trigger: 'manual' });
  drainWorker();
});

test.afterAll(closeE2eDb);

test('a US reply is classified, rescored from D to C and gets a threaded reply draft', async ({
  page,
}) => {
  const db = e2eDb();
  const [before] = await db.select().from(leadTable).where(eq(leadTable.id, us.leadId));
  expect([before?.fitScore, before?.conversionScore, before?.grade]).toEqual([60, 48, 'D']);

  dropInbound('us', {
    id: 'us-reply-1',
    from: us.contactEmail,
    to: ['outreach-us@example.com'],
    subject: 'Re: A quick idea for your website',
    text: 'Sounds interesting, what would a new site cost?',
    inReplyTo: '<us1@outreach-us.example>',
  });
  await enqueueJob('ingest-reply', 'poll', { mailboxId: 'us' });
  drainWorker();

  await signIn(page);

  // Inbox: intent chip and the pricing ask.
  await page.goto('/inbox');
  const list = page.getByRole('region', { name: inbox.title });
  await expect(list.getByText(inbox.intent.interested, { exact: true })).toBeVisible();
  await expect(list.getByText(inbox.asks.price).first()).toBeVisible();

  // Lead detail: Replied, grade C, a second score point.
  await page.goto(`/leads/${us.leadId}`);
  await expect(page.getByText(common.stage.replied, { exact: true }).first()).toBeVisible();
  await expect(page.getByLabel(common.grade.C, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('img', { name: messages.LeadDetail.score.chartLabel })).toBeVisible();
  const events = await db.select().from(scoreEvent).where(eq(scoreEvent.leadId, us.leadId));
  expect(events.map((e) => e.grade).sort()).toEqual(['C', 'D']);

  // Approvals: a reply draft threaded to the reply.
  const [reply] = await db
    .select()
    .from(message)
    .where(and(eq(message.leadId, us.leadId), eq(message.direction, 'in')));
  const [d] = await db
    .select()
    .from(draft)
    .where(and(eq(draft.leadId, us.leadId), eq(draft.kind, 'reply')));
  expect(d?.status).toBe('pending_approval');
  expect(d?.inReplyToMessageId).toBe(reply?.id);

  await page.goto('/approvals');
  await expect(page.getByTestId('approval-item')).toHaveCount(1);
  await page
    .getByTestId('approval-item')
    .getByRole('button', { name: new RegExp(approvals.kind.reply) })
    .click();
  await expect(page.getByText('what would a new site cost')).toBeVisible();
});

test('a Hindi reply shows the non-English banner and creates no suggested draft', async ({
  page,
}) => {
  const db = e2eDb();
  dropInbound('in', {
    id: 'in-reply-1',
    from: inn.contactEmail,
    to: ['outreach-in@example.com'],
    subject: 'Re: आपकी वेबसाइट के लिए एक विचार',
    text: 'नमस्ते, अभी नहीं। मार्च में बात करते हैं।',
    inReplyTo: '<in1@outreach-in.example>',
  });
  await enqueueJob('ingest-reply', 'poll', { mailboxId: 'in' });
  drainWorker();

  await signIn(page);
  await page.goto('/inbox');
  const list = page.getByRole('region', { name: inbox.title });
  await list.getByRole('button', { name: /आपकी वेबसाइट/ }).click();
  await expect(page.getByRole('note')).toHaveText(inbox.nonEnglishBanner);

  const drafts = await db.select().from(draft).where(eq(draft.leadId, inn.leadId));
  expect(drafts).toHaveLength(0);
});

test('a calendar booking moves the lead to Meeting booked', async ({ page }) => {
  dropBooking({
    eventId: 'evt-1',
    startsAt: new Date(Date.now() + 7 * 24 * 3600_000),
    attendeeEmails: [us.contactEmail],
    updatedAt: new Date(),
  });
  await enqueueJob('calendar', 'poll', {});
  drainWorker();

  await signIn(page);
  await page.goto(`/leads/${us.leadId}`);
  await expect(page.getByText(common.stage.meeting_booked, { exact: true }).first()).toBeVisible();
});
