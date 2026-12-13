import { eq, sql } from 'drizzle-orm';
import { DEFAULT_API_BUDGETS } from '@leadgen/core/usage';
import type { Db } from './client';
import { appSetting, countryPolicy, mailbox, user, type Role } from './schema';

// Reference data every installation needs (not fake data). Runs after migrations in
// `pnpm db:migrate`, which is also what the compose `migrate` service and `pnpm start` run.
// Every write is insert-if-missing: an existing row is never changed, so a policy row that
// counsel has reviewed (email_allowed, reviewed_by, reviewed_at) is never reverted.

const LEGAL_NOTE =
  'DRAFT: awaiting legal review (PLAN Phase 0 compliance item). Email stays disabled until reviewed_by/reviewed_at are set.';

/** Draft IN/US/GB policies: email disabled until counsel signs off (legal-review-checklist.md). */
export const DRAFT_COUNTRY_POLICIES = [
  {
    country: 'IN',
    tier: 'primary',
    emailAllowed: false,
    requiresConsent: false,
    allowSoleTraders: false,
    phoneOutreach: 'manual_only',
    footerTemplateKey: 'footer_in_en',
    legalBasisNote: LEGAL_NOTE,
    sendDays: [1, 2, 3, 4, 5, 6],
    sendWindowLocal: '10:00-18:00',
    dailyCap: 30,
  },
  {
    country: 'US',
    tier: 'primary',
    emailAllowed: false,
    requiresConsent: false,
    allowSoleTraders: false,
    phoneOutreach: 'none',
    footerTemplateKey: 'footer_us_en',
    legalBasisNote: LEGAL_NOTE,
    sendDays: [1, 2, 3, 4, 5],
    sendWindowLocal: '09:00-17:00',
    dailyCap: 30,
  },
  {
    country: 'GB',
    tier: 'secondary',
    emailAllowed: false,
    requiresConsent: true,
    allowSoleTraders: false,
    phoneOutreach: 'none',
    legalBasisNote: 'Placeholder: not in scope for launch. ' + LEGAL_NOTE,
  },
] satisfies (typeof countryPolicy.$inferInsert)[];

/** The env keys seedReference reads. Empty values count as unset. */
export interface ReferenceEnv {
  ADMIN_EMAIL?: string | undefined;
  MAILER?: string | undefined;
  MAILBOX_IN_FROM?: string | undefined;
  MAILBOX_IN_UNSUBSCRIBE?: string | undefined;
  MAILBOX_US_FROM?: string | undefined;
  MAILBOX_US_UNSUBSCRIBE?: string | undefined;
}

const MAILBOX_PROVIDERS = ['fake', 'gmail', 'zoho'] as const;
type MailboxProvider = (typeof MAILBOX_PROVIDERS)[number];

const value = (v: string | undefined, fallback: string) => (v?.trim() ? v.trim() : fallback);

/**
 * One sending mailbox per launch market (`in`, `us`), from MAILBOX_*_FROM and
 * MAILBOX_*_UNSUBSCRIBE (or the .env.example defaults), provider from MAILER, cap 30.
 */
export function referenceMailboxes(env: ReferenceEnv): (typeof mailbox.$inferInsert)[] {
  const provider = value(env.MAILER, 'fake');
  if (!(MAILBOX_PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(`MAILER must be one of ${MAILBOX_PROVIDERS.join(', ')}, got "${provider}"`);
  }
  const base = { provider: provider as MailboxProvider, dailyNewContactCap: 30 };
  return [
    {
      ...base,
      id: 'in',
      country: 'IN',
      fromAddress: value(env.MAILBOX_IN_FROM, 'outreach-in@example.com'),
      unsubscribeAddress: value(env.MAILBOX_IN_UNSUBSCRIBE, 'unsubscribe-in@example.com'),
    },
    {
      ...base,
      id: 'us',
      country: 'US',
      fromAddress: value(env.MAILBOX_US_FROM, 'outreach-us@example.com'),
      unsubscribeAddress: value(env.MAILBOX_US_UNSUBSCRIBE, 'unsubscribe-us@example.com'),
    },
  ];
}

/**
 * Decision: the kill switch starts disengaged, because the draft country policies already
 * block email until legal review.
 */
export const REFERENCE_SETTINGS = [
  { key: 'kill_switch', value: { engaged: false } },
  { key: 'api_budgets', value: DEFAULT_API_BUDGETS },
] satisfies (typeof appSetting.$inferInsert)[];

export interface ReferenceSeedResult {
  /** The admin email that is guaranteed to have an app_user row, or null when ADMIN_EMAIL is unset. */
  adminEmail: string | null;
}

/** Normalised form used for app_user.email and for sign-in lookups. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function seedReference(db: Db, env: ReferenceEnv): Promise<ReferenceSeedResult> {
  const adminEmail = env.ADMIN_EMAIL?.trim() ? normaliseEmail(env.ADMIN_EMAIL) : null;
  if (adminEmail) {
    await db.insert(user).values({ email: adminEmail, role: 'admin' }).onConflictDoNothing();
  }
  await db.insert(countryPolicy).values(DRAFT_COUNTRY_POLICIES).onConflictDoNothing();
  await db.insert(mailbox).values(referenceMailboxes(env)).onConflictDoNothing();
  await db.insert(appSetting).values(REFERENCE_SETTINGS).onConflictDoNothing();
  return { adminEmail };
}

/** The app_user for a sign-in email (case-insensitive), or null. */
export async function findUserByEmail(
  db: Db,
  email: string,
): Promise<{ id: string; email: string; role: Role } | null> {
  const [row] = await db
    .select({ id: user.id, email: user.email, role: user.role })
    .from(user)
    .where(eq(sql`lower(${user.email})`, normaliseEmail(email)))
    .limit(1);
  return row ?? null;
}
