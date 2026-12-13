import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import type { CompanyDetails } from '@leadgen/core/compliance';
import type { Db } from '../client';
import {
  campaign,
  company,
  contact,
  countryPolicy,
  draft,
  lead,
  mailbox,
  message,
  user,
  type Role,
} from '../schema';

// Test data factories with IN and US presets. Fake businesses only: *.example domains,
// reserved phone ranges (+91 98765 00xxx, +1 512-555-01xx) and place ids prefixed FAKE_.

export type Preset = 'IN' | 'US';

export const PRESETS = {
  IN: {
    country: 'IN',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    city: 'Ahmedabad',
    region: 'GJ',
    cityTier: 1,
    mailboxId: 'in',
    phone: (n: number) => `+919876500${String(n % 1000).padStart(3, '0')}`,
  },
  US: {
    country: 'US',
    timezone: 'America/Chicago',
    currency: 'USD',
    city: 'Austin',
    region: 'TX',
    cityTier: 1,
    mailboxId: 'us',
    phone: (n: number) => `+15125550${String(100 + (n % 100))}`,
  },
} as const;

/** COMPANY_* values for tests (footers need all four). */
export const TEST_COMPANY_DETAILS: CompanyDetails = {
  legalName: 'Example Outreach Services LLP',
  postalAddress: '1 Example Road, Navrangpura, Ahmedabad 380009, India',
  grievanceEmail: 'grievance@example.com',
  privacyNoticeUrl: 'https://example.com/privacy',
};

/** The same values as env keys, for the e2e server and worker. */
export const TEST_COMPANY_ENV = {
  COMPANY_LEGAL_NAME: TEST_COMPANY_DETAILS.legalName!,
  COMPANY_POSTAL_ADDRESS: TEST_COMPANY_DETAILS.postalAddress!,
  GRIEVANCE_CONTACT_EMAIL: TEST_COMPANY_DETAILS.grievanceEmail!,
  PRIVACY_NOTICE_URL: TEST_COMPANY_DETAILS.privacyNoticeUrl!,
};

let seq = 0;
const next = () => ++seq;
const pad = (n: number, w = 3) => String(n).padStart(w, '0');

type CampaignRow = typeof campaign.$inferSelect;
type CompanyRow = typeof company.$inferSelect;
type LeadRow = typeof lead.$inferSelect;
type ContactRow = typeof contact.$inferSelect;
type DraftRow = typeof draft.$inferSelect;
type MessageRow = typeof message.$inferSelect;
type MailboxRow = typeof mailbox.$inferSelect;
type UserRow = typeof user.$inferSelect;

export async function insertUser(
  db: Db,
  role: Role = 'admin',
  overrides: Partial<typeof user.$inferInsert> = {},
): Promise<UserRow> {
  const [row] = await db
    .insert(user)
    .values({
      email: `${role}-${next()}-${randomUUID().slice(0, 8)}@example.com`,
      role,
      ...overrides,
    })
    .returning();
  return row!;
}

export async function insertCampaign(
  db: Db,
  o: { country: string } & Partial<typeof campaign.$inferInsert>,
): Promise<CampaignRow> {
  const n = next();
  const p = PRESETS[o.country as Preset];
  const [row] = await db
    .insert(campaign)
    .values({
      name: `Test campaign ${o.country} ${n}`,
      industries: [o.country === 'IN' ? 'dental clinics' : 'plumbers'],
      locations: p ? [{ city: p.city, region: p.region }] : [],
      status: 'active',
      ...o,
    })
    .returning();
  return row!;
}

export async function insertCompany(
  db: Db,
  preset: Preset,
  overrides: Partial<typeof company.$inferInsert> = {},
): Promise<CompanyRow> {
  const n = next();
  const p = PRESETS[preset];
  const slug = preset === 'IN' ? `sample-dental-${n}` : `sample-plumbing-${n}`;
  const name = preset === 'IN' ? `Sample Dental Care ${n}` : `Sample Plumbing ${n}`;
  const [row] = await db
    .insert(company)
    .values({
      placeId: `FAKE_${preset}_F${pad(n, 4)}`,
      name,
      domain: `${slug}.example`,
      websiteUrl: `https://${slug}.example/`,
      websiteSource: 'places',
      hasWebsite: true,
      phoneE164: p.phone(n),
      phoneSource: 'places',
      addressText:
        preset === 'IN' ? `${n} CG Road, Ahmedabad, Gujarat` : `${n} Congress Ave, Austin, TX`,
      addressSource: 'places',
      nameSource: 'places',
      category: preset === 'IN' ? 'dentist' : 'plumber',
      country: p.country,
      region: p.region,
      city: p.city,
      timezone: p.timezone,
      currency: p.currency,
      cityTier: p.cityTier,
      source: 'places',
      matchText: `${name.toLowerCase()} ${p.city.toLowerCase()}`,
      lastRefreshedAt: new Date(),
      ...overrides,
    })
    .returning();
  return row!;
}

export async function insertLead(
  db: Db,
  o: { companyId: string } & Partial<typeof lead.$inferInsert>,
): Promise<LeadRow> {
  const [row] = await db.insert(lead).values(o).returning();
  return row!;
}

/** A company with one lead (and, when `campaign` is true, a campaign of the same country). */
export async function insertCompanyLead(
  db: Db,
  preset: Preset,
  o: {
    company?: Partial<typeof company.$inferInsert>;
    lead?: Partial<typeof lead.$inferInsert>;
    campaign?: boolean;
  } = {},
): Promise<{ company: CompanyRow; lead: LeadRow; campaign: CampaignRow | null }> {
  const c = o.campaign ? await insertCampaign(db, { country: preset }) : null;
  const co = await insertCompany(db, preset, o.company);
  const l = await insertLead(db, { companyId: co.id, campaignId: c?.id ?? null, ...o.lead });
  return { company: co, lead: l, campaign: c };
}

export async function insertContact(
  db: Db,
  o: { companyId: string } & Partial<typeof contact.$inferInsert>,
): Promise<ContactRow> {
  const n = next();
  const domain = `contact-${n}.example`;
  const [row] = await db
    .insert(contact)
    .values({
      email: `info${n}@${domain}`,
      emailSourceUrl: `https://${domain}/contact`,
      roleAddress: true,
      consentBasis: 'legitimate_interest',
      status: 'active',
      mxOk: true,
      checkedAt: new Date(),
      ...o,
    })
    .returning();
  return row!;
}

export async function insertDraft(
  db: Db,
  o: { leadId: string } & Partial<typeof draft.$inferInsert>,
): Promise<DraftRow> {
  const subject = o.subject ?? 'A quick idea for your website';
  const body =
    o.body ??
    'Hello,\n\nWe noticed your clinic has no website listed on Google Maps. We build simple sites with online booking for clinics.\n\nWould a short call next week be useful?';
  const [row] = await db
    .insert(draft)
    .values({
      kind: 'first_touch',
      language: 'en',
      status: 'pending_approval',
      model: 'claude-sonnet-5-5',
      provider: 'fake',
      promptVersion: 'draft.v1',
      originalSubject: subject,
      originalBody: body,
      ...o,
      subject,
      body,
    })
    .returning();
  return row!;
}

export async function insertMessage(
  db: Db,
  o: { leadId: string; direction: 'in' | 'out' } & Partial<typeof message.$inferInsert>,
): Promise<MessageRow> {
  const id = randomUUID();
  const now = new Date();
  const base: Partial<typeof message.$inferInsert> =
    o.direction === 'out'
      ? {
          providerMsgId: `fake-${id}`,
          rfcMessageId: `<${id}@outreach.example>`,
          threadId: `fake-thread-${id}`,
          subject: 'A quick idea for your website',
          bodyText: 'Hello,\n\nA short note about your website.',
          sentAt: now,
        }
      : {
          providerMsgId: `fake-in-${id}`,
          rfcMessageId: `<${id}@reply.example>`,
          subject: 'Re: A quick idea for your website',
          bodyText: 'Thanks, tell me more.',
          receivedAt: now,
        };
  const [row] = await db
    .insert(message)
    .values({ ...base, ...o })
    .returning();
  return row!;
}

export async function insertMailbox(
  db: Db,
  o: { id: string; country: string } & Partial<typeof mailbox.$inferInsert>,
): Promise<MailboxRow> {
  const [row] = await db
    .insert(mailbox)
    .values({
      fromAddress: `outreach-${o.id}@example.com`,
      unsubscribeAddress: `unsubscribe-${o.id}@example.com`,
      provider: 'fake',
      dailyNewContactCap: 30,
      ...o,
    })
    .returning();
  return row!;
}

/**
 * Mark the IN and US policies reviewed by `adminId` with email allowed. `allDays` opens
 * every day and the whole day (send days 1–7, window 00:00-24:00), for e2e and tests that
 * must not depend on the clock.
 */
export async function reviewPolicies(
  db: Db,
  adminId: string,
  o: { allDays?: boolean } = {},
): Promise<void> {
  await db
    .update(countryPolicy)
    .set({
      emailAllowed: true,
      reviewedBy: adminId,
      reviewedAt: new Date(),
      ...(o.allDays ? { sendDays: [1, 2, 3, 4, 5, 6, 7], sendWindowLocal: '00:00-24:00' } : {}),
    })
    .where(inArray(countryPolicy.country, ['IN', 'US']));
}
