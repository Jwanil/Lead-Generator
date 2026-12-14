import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { approvalHash } from '@leadgen/core/compliance';
import { nationalHolidays } from '@leadgen/core/compliance';
import {
  activity,
  draft as draftTable,
  findUserByEmail,
  lead as leadTable,
  needSignal,
} from '@leadgen/db';
import { insertCompanyLead, insertContact, insertDraft, type Preset } from '@leadgen/db/testing';
import { E2E_EMAIL, E2E_REDIS_URL } from './constants';
import { signIn } from './helpers/auth';
import { closeE2eDb, e2eDb, resetE2eState } from './helpers/db';
import { dropInbound, readOutbox } from './helpers/mail';
import { messages } from './helpers/messages';
import { enqueueJob } from './helpers/queue';
import { drainWorker } from './helpers/worker';

// Approval, send, unsubscribe and kill switch, end to end with FakeMailer. The steps share
// state (the IN lead is contacted in step 1 and unsubscribes in step 3), so they run in order.
test.describe.configure({ mode: 'serial' });

const L = messages.Leads;
const A = messages.Approvals;
const K = messages.Compliance;
const D = messages.LeadDetail;
const common = messages.Common;

// A drain waits for the send queue's rate limiter (one job per 60 s), so drains that run a
// send job get a timeout well above that window.
const SEND_DRAIN_MS = 180_000;

/** Today's calendar date in the country's own time zone, as YYYY-MM-DD. */
function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
}

function skipOnHoliday(country: 'IN' | 'US', timeZone: string): void {
  const today = todayIn(timeZone);
  const year = Number(today.slice(0, 4));
  test.skip(
    nationalHolidays(country, year).some((h) => h.date === today),
    'national holiday',
  );
}

/**
 * Clears the send queue's rate-limiter key, so one send job does not make the next one wait
 * out the 60 s window. The limiter is a throttle, not a compliance check.
 */
async function clearSendLimiter(): Promise<void> {
  const redis = new Redis(E2E_REDIS_URL, { maxRetriesPerRequest: 1 });
  try {
    await redis.del('bull:send:limiter');
  } finally {
    redis.disconnect();
  }
}

async function drainSends(): Promise<void> {
  await clearSendLimiter();
  drainWorker({ timeoutMs: SEND_DRAIN_MS });
}

interface Seed {
  company: { id: string; name: string; domain: string | null };
  lead: { id: string };
  contact: { id: string; email: string };
  fact: string;
}

/** A `new` lead with needs, a score, a campaign and an active role contact (fake business). */
async function seedLead(market: Preset): Promise<Seed> {
  const db = e2eDb();
  const tag = randomUUID().slice(0, 8);
  // A fresh domain and address every run: suppression rows are permanent, so an address that
  // unsubscribed in an earlier run would stay blocked.
  const domain = `e2e-${market.toLowerCase()}-${tag}.example`;
  const { company, lead } = await insertCompanyLead(db, market, {
    campaign: true,
    company: {
      placeId: `FAKE_${market}_OUT_${tag}`,
      name: market === 'IN' ? `Outreach Dental Care ${tag}` : `Outreach Plumbing ${tag}`,
      nameSource: 'website',
      domain,
      websiteUrl: `https://${domain}/`,
    },
    lead: {
      stage: 'new',
      grade: 'A',
      fitScore: 75,
      conversionScore: 85,
      needsStatus: 'found',
    },
  });
  const contact = await insertContact(db, {
    companyId: company.id,
    email: `info-${tag}@${domain}`,
    emailSourceUrl: market === 'IN' ? `https://${domain}/contact` : null,
  });
  const fact = `No online booking on ${domain}`;
  await db.insert(needSignal).values({
    leadId: lead.id,
    service: 'booking',
    evidence: fact,
    confidence: 0.85,
    source: 'rule',
    ruleKey: 'no_booking',
  });
  return { company, lead, contact, fact };
}

/** Leads page: select the lead and queue its first-touch draft, then let the worker write it. */
async function queueDraftFromLeads(page: Page, s: Seed): Promise<void> {
  await page.goto('/leads');
  await page.getByRole('checkbox', { name: `Select ${s.company.name}` }).check();
  await page
    .getByRole('group', { name: L.bulk.label })
    .getByRole('button', { name: L.bulk.queueDrafts })
    .click();
  await expect(page.getByText('1 draft queued')).toBeVisible();
  drainWorker();
}

async function openApproval(page: Page, s: Seed) {
  await page.goto('/approvals');
  const item = page.getByTestId('approval-item').filter({ hasText: s.company.name });
  await expect(item).toHaveCount(1);
  await item.getByRole('button').click();
  return item;
}

/** A timeline row for an activity type, matched on its label from LeadDetail.json. */
function timelineEntry(page: Page, type: keyof typeof D.timeline.type) {
  return page.getByTestId('timeline').getByText(D.timeline.type[type], { exact: true });
}

/** The block reasons shown under a "Send blocked" timeline row (a draft can have several). */
function timelineReasons(page: Page, reason: keyof typeof D.timeline.reason) {
  return page.getByTestId('timeline-reasons').filter({ hasText: D.timeline.reason[reason] });
}

async function activities(leadId: string, type: string) {
  return e2eDb()
    .select()
    .from(activity)
    .where(and(eq(activity.leadId, leadId), eq(activity.type, type)));
}

async function draftOf(leadId: string) {
  const rows = await e2eDb().select().from(draftTable).where(eq(draftTable.leadId, leadId));
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

let inn: Seed;
let us: Seed;

test.beforeAll(async () => {
  await resetE2eState();
  inn = await seedLead('IN');
  us = await seedLead('US');
});

test.afterAll(async () => {
  await closeE2eDb();
});

test('an approved IN email is sent with the footer and List-Unsubscribe, and the lead is Contacted', async ({
  page,
}) => {
  skipOnHoliday('IN', 'Asia/Kolkata');
  await signIn(page);
  await queueDraftFromLeads(page, inn);

  await openApproval(page, inn);
  await expect(page.getByTestId('cited-facts')).toContainText(inn.fact);
  const preview = page.getByTestId('email-preview');
  await expect(preview).toContainText(`We found ${inn.contact.email} published on`);
  await expect(preview).toContainText('<mailto:unsubscribe-in@example.com?subject=unsubscribe>');
  await expect(preview).toContainText("Reply 'unsubscribe' and we will not contact you again.");

  await page.getByRole('button', { name: A.actions.approve, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: A.actions.approved })).toBeVisible();
  await drainSends();

  const out = readOutbox('in');
  expect(out).toHaveLength(1);
  const mail = out[0]!.email;
  expect(mail.to).toBe(inn.contact.email);
  expect(mail.headers['List-Unsubscribe']).toBe(
    '<mailto:unsubscribe-in@example.com?subject=unsubscribe>',
  );
  expect(
    mail.text.trimEnd().endsWith("Reply 'unsubscribe' and we will not contact you again."),
  ).toBe(true);
  expect(mail.text).toContain(`We found ${inn.contact.email} published on`);

  await page.goto(`/leads/${inn.lead.id}`);
  await expect(page.getByText(common.stage.contacted, { exact: true }).first()).toBeVisible();
  await expect(timelineEntry(page, 'email_sent')).toBeVisible();
});

test('an unapproved draft cannot be sent: nothing leaves, and the timeline says why', async ({
  page,
}) => {
  skipOnHoliday('US', 'America/Chicago');
  await signIn(page);
  await queueDraftFromLeads(page, us);
  const d = await draftOf(us.lead.id);
  expect(d.status).toBe('pending_approval');

  await enqueueJob('send', 'draft', { draftId: d.id });
  await drainSends();

  expect(readOutbox('us')).toHaveLength(0);
  const blocked = await activities(us.lead.id, 'send.blocked');
  expect(blocked).toHaveLength(1);
  expect((blocked[0]!.payload as { reasons: string[] }).reasons).toContain('not_approved');

  await page.goto(`/leads/${us.lead.id}`);
  await expect(timelineEntry(page, 'send_blocked')).toBeVisible();
  await expect(timelineReasons(page, 'not_approved')).toBeVisible();
  expect((await draftOf(us.lead.id)).status).toBe('pending_approval');
});

test('an unsubscribe reply suppresses the address, marks the lead Lost and blocks later sends', async ({
  page,
}) => {
  skipOnHoliday('IN', 'Asia/Kolkata');
  dropInbound('in', {
    id: `e2e-unsub-${randomUUID()}`,
    from: inn.contact.email,
    to: ['unsubscribe-in@example.com'],
    subject: 'unsubscribe',
    text: 'unsubscribe',
  });
  await enqueueJob('ingest-reply', 'poll', { mailboxId: 'in' });
  drainWorker();

  await signIn(page);
  await page.goto('/compliance');
  await page.getByLabel(K.suppressions.search).fill(inn.contact.email);
  const row = page.getByRole('row').filter({ hasText: inn.contact.email });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(K.suppressions.reasons.unsubscribed);

  const [l] = await e2eDb().select().from(leadTable).where(eq(leadTable.id, inn.lead.id));
  expect(l!.stage).toBe('lost');
  await page.goto(`/leads/${inn.lead.id}`);
  await expect(page.getByText(common.stage.lost, { exact: true }).first()).toBeVisible();

  // An approved follow-up whose approval hash is valid still cannot go out.
  const db = e2eDb();
  const admin = await findUserByEmail(db, E2E_EMAIL);
  const subject = 'Following up on online booking';
  const body = 'Hello,\n\nA short follow-up about online booking for your clinic.';
  const followUp = await insertDraft(db, {
    leadId: inn.lead.id,
    contactId: inn.contact.id,
    kind: 'follow_up',
    status: 'approved',
    subject,
    body,
    reviewerUserId: admin!.id,
    approvedAt: new Date(),
    approvedHash: approvalHash(subject, body),
  });
  await enqueueJob('send', 'draft', { draftId: followUp.id });
  await drainSends();

  expect(readOutbox('in')).toHaveLength(1);
  const blocked = await activities(inn.lead.id, 'send.blocked');
  expect(blocked).toHaveLength(1);
  expect((blocked[0]!.payload as { reasons: string[] }).reasons).toContain('email_suppressed');
  await page.goto(`/leads/${inn.lead.id}`);
  await expect(timelineEntry(page, 'send_blocked')).toBeVisible();
  await expect(timelineReasons(page, 'email_suppressed')).toBeVisible();
});

test('the kill switch stops an approved send until it is released', async ({ page }) => {
  skipOnHoliday('US', 'America/Chicago');
  await signIn(page);

  await page.goto('/compliance');
  await page.getByRole('button', { name: K.killSwitch.engage }).click();
  await page.getByRole('dialog').getByRole('button', { name: K.killSwitch.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: K.killSwitch.stateOn })).toBeVisible();

  await openApproval(page, us);
  await page.getByRole('button', { name: A.actions.approve, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: A.actions.approved })).toBeVisible();
  await drainSends();
  expect(readOutbox('us')).toHaveLength(0);
  const blocked = await activities(us.lead.id, 'send.blocked');
  expect(
    blocked.some((a) => (a.payload as { reasons: string[] }).reasons.includes('kill_switch')),
  ).toBe(true);

  await page.goto('/compliance');
  await page.getByRole('button', { name: K.killSwitch.release }).click();
  await page.getByRole('dialog').getByRole('button', { name: K.killSwitch.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: K.killSwitch.stateOff })).toBeVisible();

  // Nothing re-enqueues the send by hand: releasing the switch asks the worker for a send
  // sweep, which re-enqueues the approved draft through the gate (final review I1).
  await drainSends();
  const out = readOutbox('us');
  expect(out).toHaveLength(1);
  expect(out[0]!.email.to).toBe(us.contact.email);
  expect((await draftOf(us.lead.id)).status).toBe('sent');
});
