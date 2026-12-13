// Loads everything the compliance gate needs, in one place, so the send path and the
// drafting path judge a lead from the same facts. It throws when the ids do not belong
// together (no context means no send).
import { and, eq, gte, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  isValidTimeZone,
  localParts,
  zonedTimeToUtc,
  type CompanyDetails,
  type ComposedEmail,
  type CountryPolicyView,
  type SendContext,
} from '@leadgen/core/compliance';
import {
  appSetting,
  campaign,
  company,
  contact,
  countryPolicy,
  draft,
  lead,
  mailbox,
  message,
  user,
} from '../schema';
import type { DbOrTx } from './activity';
import { holidaySet } from './holidays';
import { suppressionStatus } from './suppression';

/**
 * Decision: daily counters reset at the mailbox market's midnight (IN Asia/Kolkata, US
 * America/New_York); the per-domain cap is a rolling 24 hours. Other markets use UTC until
 * they get a mailbox.
 */
const MARKET_TZ: Record<string, string> = { IN: 'Asia/Kolkata', US: 'America/New_York' };

/** Stages that mean a company has already heard from us through some lead. */
const CONTACTED_STAGES = [
  'contacted',
  'replied',
  'meeting_booked',
  'proposal_sent',
  'won',
] as const;

/** Days of holidays to load: nextSendWindowStart searches 21 days, from as late as tomorrow. */
const HOLIDAY_DAYS = 23;
const DAY_MS = 86_400_000;

type PolicyRow = typeof countryPolicy.$inferSelect;

function toPolicyView(row: PolicyRow): CountryPolicyView {
  return {
    country: row.country,
    tier: row.tier,
    emailAllowed: row.emailAllowed,
    requiresConsent: row.requiresConsent,
    allowSoleTraders: row.allowSoleTraders,
    footerTemplateKey: row.footerTemplateKey,
    privacyNoticeUrl: row.privacyNoticeUrl,
    sendDays: row.sendDays,
    sendWindowLocal: row.sendWindowLocal,
    dailyCap: row.dailyCap,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
  };
}

export async function loadPolicy(db: DbOrTx, country: string): Promise<CountryPolicyView | null> {
  const [row] = await db
    .select()
    .from(countryPolicy)
    .where(eq(countryPolicy.country, country.trim().toUpperCase()))
    .limit(1);
  return row ? toPolicyView(row) : null;
}

const count = sql<number>`count(*)::int`;

/** Fail closed: only an explicit `{ engaged: false }` means the kill switch is off. */
async function killSwitchEngaged(db: DbOrTx): Promise<boolean> {
  const [row] = await db
    .select({ value: appSetting.value })
    .from(appSetting)
    .where(eq(appSetting.key, 'kill_switch'))
    .limit(1);
  const v = row?.value;
  return !(v !== null && typeof v === 'object' && (v as { engaged?: unknown }).engaged === false);
}

export async function loadSendContext(
  db: DbOrTx,
  a: {
    stage: 'draft' | 'send';
    leadId: string;
    contactId: string;
    draftId: string | null;
    now: Date;
    companyDetails: CompanyDetails;
    composed: ComposedEmail | null;
  },
): Promise<SendContext> {
  const [lr] = await db
    .select({ lead, company })
    .from(lead)
    .innerJoin(company, eq(lead.companyId, company.id))
    .where(eq(lead.id, a.leadId))
    .limit(1);
  if (!lr) throw new Error(`loadSendContext: lead ${a.leadId} not found`);
  const co = lr.company;

  const [ct] = await db.select().from(contact).where(eq(contact.id, a.contactId)).limit(1);
  if (!ct || ct.companyId !== co.id) {
    throw new Error(`loadSendContext: contact ${a.contactId} does not belong to lead ${a.leadId}`);
  }

  let draftView: SendContext['draft'] = null;
  if (a.draftId) {
    const [dr] = await db
      .select({ draft, reviewerRole: user.role })
      .from(draft)
      .leftJoin(user, eq(draft.reviewerUserId, user.id))
      .where(eq(draft.id, a.draftId))
      .limit(1);
    if (!dr || dr.draft.leadId !== a.leadId) {
      throw new Error(`loadSendContext: draft ${a.draftId} does not belong to lead ${a.leadId}`);
    }
    if (dr.draft.contactId && dr.draft.contactId !== ct.id) {
      throw new Error(`loadSendContext: draft ${a.draftId} is for another contact`);
    }
    const d = dr.draft;
    draftView = {
      id: d.id,
      kind: d.kind,
      status: d.status,
      subject: d.subject,
      body: d.body,
      language: d.language,
      reviewerUserId: d.reviewerUserId,
      reviewerRole: dr.reviewerRole,
      approvedAt: d.approvedAt,
      approvedHash: d.approvedHash,
    };
  }

  const campaignRow = lr.lead.campaignId
    ? (
        await db
          .select({ status: campaign.status, dailySendCap: campaign.dailySendCap })
          .from(campaign)
          .where(eq(campaign.id, lr.lead.campaignId))
          .limit(1)
      )[0]
    : undefined;

  const policy = await loadPolicy(db, co.country);

  const [mb] = await db
    .select()
    .from(mailbox)
    .where(eq(mailbox.country, co.country))
    .orderBy(mailbox.id)
    .limit(1);

  const suppressed = await suppressionStatus(db, ct.email);
  const killSwitch = await killSwitchEngaged(db);

  const [other] = await db
    .select({ id: lead.id })
    .from(lead)
    .where(
      and(
        eq(lead.companyId, co.id),
        ne(lead.id, lr.lead.id),
        inArray(lead.stage, [...CONTACTED_STAGES]),
      ),
    )
    .limit(1);

  // Daily counters start at the mailbox market's local midnight.
  const marketTz = MARKET_TZ[mb?.country ?? co.country] ?? 'UTC';
  const midnight = zonedTimeToUtc(localParts(a.now, marketTz).isoDate, 0, marketTz);
  const outToday = and(eq(message.direction, 'out'), gte(message.sentAt, midnight));

  // A new contact is a first-touch send; an outbound row with no draft counts too (fail closed).
  const mailboxNewContactsToday = mb
    ? ((
        await db
          .select({ n: count })
          .from(message)
          .leftJoin(draft, eq(message.draftId, draft.id))
          .where(
            and(
              outToday,
              eq(message.mailboxId, mb.id),
              or(isNull(draft.id), eq(draft.kind, 'first_touch')),
            ),
          )
      )[0]?.n ?? 0)
    : 0;

  // Every outbound message counts toward the country and campaign caps (replies included):
  // replies are exempt from being blocked, not from being counted.
  const countrySentToday =
    (
      await db
        .select({ n: count })
        .from(message)
        .innerJoin(lead, eq(message.leadId, lead.id))
        .innerJoin(company, eq(lead.companyId, company.id))
        .where(and(outToday, eq(company.country, co.country)))
    )[0]?.n ?? 0;

  const campaignSentToday = lr.lead.campaignId
    ? ((
        await db
          .select({ n: count })
          .from(message)
          .innerJoin(lead, eq(message.leadId, lead.id))
          .where(and(outToday, eq(lead.campaignId, lr.lead.campaignId)))
      )[0]?.n ?? 0)
    : 0;

  const email = ct.email.trim().toLowerCase();
  const toDomain = email.includes('@') ? email.slice(email.lastIndexOf('@') + 1) : '';
  const domainSentLast24h = toDomain
    ? ((
        await db
          .select({ n: count })
          .from(message)
          .where(
            and(
              eq(message.direction, 'out'),
              sql`lower(${message.toDomain}) = ${toDomain}`,
              gt(message.sentAt, new Date(a.now.getTime() - DAY_MS)),
            ),
          )
      )[0]?.n ?? 0)
    : 0;

  // Holidays are keyed by the recipient's local date. With an unknown zone the gate blocks
  // anyway; the market zone just keeps the range sensible.
  const holidayTz = isValidTimeZone(co.timezone) ? co.timezone : marketTz;
  const fromIso = localParts(a.now, holidayTz).isoDate;
  const toIso = new Date(Date.parse(`${fromIso}T00:00:00Z`) + HOLIDAY_DAYS * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const holidays = await holidaySet(db, co.country, fromIso, toIso);

  return {
    stage: a.stage,
    now: a.now,
    draft: draftView,
    contact: {
      email: ct.email,
      status: ct.status,
      emailSourceUrl: ct.emailSourceUrl,
      consentBasis: ct.consentBasis,
      mxOk: ct.mxOk,
    },
    company: {
      country: co.country,
      timezone: co.timezone,
      domain: co.domain,
      soleTrader: co.soleTrader,
    },
    lead: { id: lr.lead.id, stage: lr.lead.stage, otherLeadContacted: !!other },
    campaign: campaignRow
      ? { status: campaignRow.status, dailySendCap: campaignRow.dailySendCap }
      : null,
    policy,
    mailbox: mb
      ? {
          id: mb.id,
          country: mb.country,
          paused: mb.paused,
          dailyNewContactCap: mb.dailyNewContactCap,
          unsubscribeAddress: mb.unsubscribeAddress,
          fromAddress: mb.fromAddress,
        }
      : null,
    suppressed,
    killSwitch,
    counts: { mailboxNewContactsToday, countrySentToday, campaignSentToday, domainSentLast24h },
    holidays,
    composed: a.composed,
    companyDetails: a.companyDetails,
  };
}

const envValue = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

/** Reads COMPANY_LEGAL_NAME, COMPANY_POSTAL_ADDRESS, GRIEVANCE_CONTACT_EMAIL, PRIVACY_NOTICE_URL. */
export function companyDetailsFromEnv(env: NodeJS.ProcessEnv): CompanyDetails {
  return {
    legalName: envValue(env.COMPANY_LEGAL_NAME),
    postalAddress: envValue(env.COMPANY_POSTAL_ADDRESS),
    grievanceEmail: envValue(env.GRIEVANCE_CONTACT_EMAIL),
    privacyNoticeUrl: envValue(env.PRIVACY_NOTICE_URL),
  };
}
