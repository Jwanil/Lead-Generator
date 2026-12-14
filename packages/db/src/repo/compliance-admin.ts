// Admin-side compliance operations for the Compliance page. Suppression rows are only ever
// inserted here (AGENTS hard rule 4): there is no function that removes or edits one.
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { nationalHolidays, type CountryPolicyView } from '@leadgen/core/compliance';
import type { Grade, LeadStage, Reason, SuppressionReason } from '@leadgen/core/domain';
import type { ExportSourceRow } from '@leadgen/core/export';
import {
  activity,
  audit,
  campaign,
  company,
  consent,
  contact,
  countryPolicy,
  dataRequest,
  draft,
  holiday,
  lead,
  mailbox,
  meeting,
  message,
  needSignal,
  suppression,
} from '../schema';
import type { DbOrTx } from './activity';
import { addSuppression } from './suppression';

export const SUPPRESSION_PAGE_SIZE = 50;
/**
 * Decision: 30 days for every market until counsel confirms the DPDP Rules deadline (on the
 * legal checklist).
 */
export const REQUEST_DUE_DAYS = 30;
const DAY_MS = 86_400_000;

const normEmail = (e: string) => e.trim().toLowerCase();
const normDomain = (d: string) => d.trim().toLowerCase().replace(/^@+/, '').replace(/\.$/, '');

export async function listSuppressions(
  db: DbOrTx,
  a: { q?: string; page: number },
): Promise<{
  rows: { email: string | null; domain: string | null; reason: SuppressionReason; at: Date }[];
  total: number;
}> {
  const q = a.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const where = like
    ? or(ilike(suppression.email, like), ilike(suppression.domain, like))
    : undefined;
  const page = Math.max(1, Math.floor(a.page));
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(suppression)
    .where(where);
  const rows = await db
    .select({
      email: suppression.email,
      domain: suppression.domain,
      reason: suppression.reason,
      at: suppression.createdAt,
    })
    .from(suppression)
    .where(where)
    .orderBy(desc(suppression.createdAt), desc(suppression.id))
    .limit(SUPPRESSION_PAGE_SIZE)
    .offset((page - 1) * SUPPRESSION_PAGE_SIZE);
  return { rows, total: n };
}

export async function createDataRequest(
  db: DbOrTx,
  r: {
    kind: 'access' | 'erasure' | 'grievance';
    email?: string;
    domain?: string;
    country: string;
    details?: string;
  },
  now: Date,
): Promise<string> {
  const email = r.email?.trim() ? normEmail(r.email) : null;
  const domain = r.domain?.trim() ? normDomain(r.domain) : null;
  if (!email && !domain) throw new Error('A data request needs an email or a domain');
  const [row] = await db
    .insert(dataRequest)
    .values({
      kind: r.kind,
      email,
      domain,
      country: r.country.trim().toUpperCase(),
      details: r.details?.trim() || null,
      receivedAt: now,
      dueAt: new Date(now.getTime() + REQUEST_DUE_DAYS * DAY_MS),
    })
    .returning({ id: dataRequest.id });
  return row!.id;
}

export type DataRequestRow = typeof dataRequest.$inferSelect;

export async function getDataRequest(db: DbOrTx, id: string): Promise<DataRequestRow | null> {
  const [row] = await db.select().from(dataRequest).where(eq(dataRequest.id, id));
  return row ?? null;
}

/** Open requests first (earliest due first), then the closed ones, newest first. */
export async function listDataRequests(db: DbOrTx): Promise<DataRequestRow[]> {
  return db
    .select()
    .from(dataRequest)
    .orderBy(
      sql`(${dataRequest.status} = 'open') DESC`,
      asc(sql`CASE WHEN ${dataRequest.status} = 'open' THEN ${dataRequest.dueAt} END`),
      desc(dataRequest.receivedAt),
    );
}

/** Close an open request without acting on it. The reason is appended to `details`. */
export async function rejectDataRequest(
  db: DbOrTx,
  id: string,
  userId: string,
  reason: string,
  now: Date,
): Promise<void> {
  const r = await getDataRequest(db, id);
  if (!r || r.status !== 'open') throw new Error('Request is not open');
  const details = [r.details, `Rejected: ${reason.trim()}`].filter(Boolean).join('\n');
  await db
    .update(dataRequest)
    .set({ status: 'rejected', details, handledBy: userId, completedAt: now })
    .where(eq(dataRequest.id, id));
}

export async function completeDataRequest(
  db: DbOrTx,
  id: string,
  userId: string,
  now: Date,
  exportLogId?: string,
): Promise<void> {
  await db
    .update(dataRequest)
    .set({
      status: 'completed',
      handledBy: userId,
      completedAt: now,
      exportLogId: exportLogId ?? null,
    })
    .where(eq(dataRequest.id, id));
}

/** Company ids linked to a request's email (through a contact) or domain. */
async function subjectCompanyIds(db: DbOrTx, r: DataRequestRow): Promise<string[]> {
  const ids = new Set<string>();
  if (r.email) {
    const rows = await db
      .select({ id: contact.companyId })
      .from(contact)
      .where(eq(contact.email, r.email));
    for (const x of rows) ids.add(x.id);
  }
  if (r.domain) {
    const rows = await db
      .select({ id: company.id })
      .from(company)
      .where(eq(company.domain, r.domain));
    for (const x of rows) ids.add(x.id);
  }
  return [...ids];
}

function reasonsOf(explanation: unknown): Reason[] {
  const list = (explanation as { reasons?: unknown } | null)?.reasons;
  return Array.isArray(list) ? (list as Reason[]) : [];
}

/** Every lead linked to the request's email or domain, as export source rows. */
export async function accessBundleRows(db: DbOrTx, requestId: string): Promise<ExportSourceRow[]> {
  const r = await getDataRequest(db, requestId);
  if (!r) throw new Error('Unknown data request');
  const companyIds = await subjectCompanyIds(db, r);
  if (!companyIds.length) return [];
  const leads = await db
    .select({ l: lead, c: company, campaignName: campaign.name })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .leftJoin(campaign, eq(campaign.id, lead.campaignId))
    .where(inArray(lead.companyId, companyIds))
    .orderBy(asc(lead.createdAt), asc(lead.id));
  if (!leads.length) return [];
  const leadIds = leads.map((x) => x.l.id);
  const [needs, acts, contacts, sup, lastSent] = await Promise.all([
    db.select().from(needSignal).where(inArray(needSignal.leadId, leadIds)),
    db
      .select()
      .from(activity)
      .where(inArray(activity.leadId, leadIds))
      .orderBy(asc(activity.at), asc(activity.id)),
    db.select().from(contact).where(inArray(contact.companyId, companyIds)),
    db.select({ email: suppression.email, domain: suppression.domain }).from(suppression),
    db
      .select({ leadId: message.leadId, at: sql<Date>`max(${message.sentAt})` })
      .from(message)
      .where(and(inArray(message.leadId, leadIds), eq(message.direction, 'out')))
      .groupBy(message.leadId),
  ]);
  const supEmails = new Set(sup.map((s) => s.email).filter((e): e is string => !!e));
  const supDomains = new Set(sup.map((s) => s.domain).filter((d): d is string => !!d));
  const isSuppressed = (email: string) => {
    if (supEmails.has(email)) return true;
    const labels = email.slice(email.lastIndexOf('@') + 1).split('.');
    return labels.some((_, i) => supDomains.has(labels.slice(i).join('.')));
  };
  const lastSentBy = new Map(lastSent.map((x) => [x.leadId, x.at ? new Date(x.at) : null]));
  return leads.map(({ l, c, campaignName }) => ({
    leadId: l.id,
    placeId: c.placeId,
    company: {
      name: c.name,
      nameSource: c.nameSource,
      phoneE164: c.phoneE164,
      phoneSource: c.phoneSource,
      addressText: c.addressText,
      addressSource: c.addressSource,
      websiteUrl: c.websiteUrl,
      websiteSource: c.websiteSource,
      country: c.country,
      city: c.city,
    },
    grade: (l.grade as Grade | null) ?? null,
    conversionScore: l.conversionScore,
    fitScore: l.fitScore,
    engagementScore: l.engagementScore,
    reasons: reasonsOf(l.scoreExplanation),
    stage: l.stage as LeadStage,
    needs: needs
      .filter((n) => n.leadId === l.id)
      .map((n) => ({ service: n.service, evidence: n.evidence, confidence: n.confidence })),
    contacts: contacts
      .filter((k) => k.companyId === l.companyId)
      .map((k) => ({
        email: k.email,
        status: k.status,
        suppressed: isSuppressed(k.email),
        roleAddress: k.roleAddress,
      })),
    campaignName: campaignName ?? null,
    lastContactAt: lastSentBy.get(l.id) ?? null,
    nextActionAt: l.nextActionAt,
    activity: acts
      .filter((a) => a.leadId === l.id)
      .map((a) => ({
        at: a.at,
        type: a.type,
        // Codes only: payloads can hold addresses and never leave the database in an export.
        summary: a.type,
      })),
  }));
}

const textArray = (xs: string[]) =>
  sql`ARRAY[${sql.join(
    xs.map((x) => sql`${x}`),
    sql`, `,
  )}]::text[]`;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The address as a whole address only: not inside a longer local part or domain. */
const wholeAddressPattern = (email: string) =>
  `(?<![A-Za-z0-9._%+-])${escapeRegex(email)}(?![A-Za-z0-9-]|\\.[A-Za-z0-9])`;
/** True when any string inside the jsonb column holds the whole address (decoded, any case). */
const jsonHasAddress = (col: SQL, email: string) =>
  sql`EXISTS (SELECT 1 FROM jsonb_path_query(${col}, 'strict $.**') v
    WHERE jsonb_typeof(v) = 'string' AND (v #>> '{}') ~* ${wholeAddressPattern(email)})`;

/**
 * The subject's personal data outside their contact rows, for an erasure (final review I3;
 * ARCHITECTURE §Compliance erasure duty, which wins over the plan's contact-only text):
 * - messages to or from them, or on their contacts: addresses, subject, body, translation
 *   and the suggested reply are cleared; the rows stay (redacted) for threading, caps and
 *   counts, with intent and sentiment kept;
 * - drafts addressed to them or answering their messages are deleted;
 * - consent rows (phones) on their contacts or evidenced by their messages are deleted;
 * - meetings with their contacts are deleted;
 * - activity rows whose payload holds their whole address (never a longer address that
 *   contains it), or one of their reply texts on their own leads, are deleted;
 * - their address is removed from audit `emails_found` and need evidence, and an audit's raw
 *   crawl data that names them is dropped.
 * Run before the contacts are deleted (those foreign keys are ON DELETE SET NULL).
 */
async function eraseSubjectRecords(
  tx: DbOrTx,
  email: string | null,
  contactIds: string[],
): Promise<void> {
  const byAddress = email
    ? sql`(lower(${message.fromEmail}) = ${email} OR lower(${message.toEmail}) = ${email})`
    : undefined;
  const byContact = contactIds.length ? inArray(message.contactId, contactIds) : undefined;
  const msgConds = [byAddress, byContact].filter((c) => c !== undefined);
  const msgs = msgConds.length
    ? await tx
        .select({
          id: message.id,
          leadId: message.leadId,
          direction: message.direction,
          body: message.bodyText,
        })
        .from(message)
        .where(or(...msgConds))
    : [];
  const msgIds = msgs.map((m) => m.id);
  // Their words, to find them quoted in activity payloads (notes and the like).
  const replyTexts = [
    ...new Set(
      msgs
        .filter((m) => m.direction === 'in' && m.body && m.body.trim().length >= 12)
        .map((m) => m.body!.trim()),
    ),
  ];

  // Reply texts are matched only on the subject's own leads: those their messages sit on and
  // those of their contacts' companies. A staff note elsewhere that happens to repeat a short
  // phrase ("Not interested") is someone else's data.
  const ownLeadIds = new Set(msgs.map((m) => m.leadId));
  if (contactIds.length) {
    const rows = await tx
      .select({ id: lead.id })
      .from(lead)
      .innerJoin(contact, eq(contact.companyId, lead.companyId))
      .where(inArray(contact.id, contactIds));
    for (const x of rows) ownLeadIds.add(x.id);
  }

  // Activity first, while the reply texts are still known.
  const actConds = [
    email ? jsonHasAddress(sql`${activity.payload}`, email) : undefined,
    replyTexts.length && ownLeadIds.size
      ? sql`${inArray(activity.leadId, [...ownLeadIds])} AND EXISTS (
          SELECT 1 FROM jsonb_path_query(${activity.payload}, 'strict $.**') v,
            unnest(${textArray(replyTexts)}) b
          WHERE jsonb_typeof(v) = 'string' AND position(b in v #>> '{}') > 0)`
      : undefined,
  ].filter((c) => c !== undefined);
  if (actConds.length) {
    await tx.delete(activity).where(and(sql`${activity.payload} IS NOT NULL`, or(...actConds)));
  }

  const draftConds = [
    contactIds.length ? inArray(draft.contactId, contactIds) : undefined,
    msgIds.length ? inArray(draft.inReplyToMessageId, msgIds) : undefined,
  ].filter((c) => c !== undefined);
  if (draftConds.length) await tx.delete(draft).where(or(...draftConds));

  const consentConds = [
    contactIds.length ? inArray(consent.contactId, contactIds) : undefined,
    msgIds.length ? inArray(consent.evidenceMessageId, msgIds) : undefined,
  ].filter((c) => c !== undefined);
  if (consentConds.length) await tx.delete(consent).where(or(...consentConds));

  if (contactIds.length) await tx.delete(meeting).where(inArray(meeting.contactId, contactIds));

  if (msgIds.length) {
    await tx
      .update(message)
      .set({
        fromEmail: email
          ? sql`CASE WHEN lower(${message.fromEmail}) = ${email} THEN NULL ELSE ${message.fromEmail} END`
          : message.fromEmail,
        toEmail: email
          ? sql`CASE WHEN lower(${message.toEmail}) = ${email} THEN NULL ELSE ${message.toEmail} END`
          : message.toEmail,
        contactId: null,
        subject: null,
        bodyText: null,
        translationEn: null,
        classification: sql`CASE WHEN ${message.classification} IS NULL THEN NULL
          ELSE ${message.classification} || '{"suggested_reply": null}'::jsonb END`,
      })
      .where(inArray(message.id, msgIds));
  }

  if (email) {
    const pattern = wholeAddressPattern(email);
    await tx
      .update(audit)
      .set({
        emailsFound: sql`ARRAY(SELECT e FROM unnest(${audit.emailsFound}) e WHERE lower(e) <> ${email})`,
        raw: sql`CASE WHEN ${jsonHasAddress(sql`${audit.raw}`, email)} THEN NULL ELSE ${audit.raw} END`,
      })
      .where(
        sql`EXISTS (SELECT 1 FROM unnest(${audit.emailsFound}) e WHERE lower(e) = ${email})
          OR ${jsonHasAddress(sql`${audit.raw}`, email)}`,
      );
    await tx
      .update(needSignal)
      .set({ evidence: sql`regexp_replace(${needSignal.evidence}, ${pattern}, '[erased]', 'gi')` })
      .where(sql`${needSignal.evidence} ~* ${pattern}`);
  }
}

/**
 * Erase a data subject, in one transaction:
 * - with an email: their personal data outside the contact rows (eraseSubjectRecords:
 *   messages redacted; drafts, consents, meetings and matching activity deleted), then every
 *   contact row with that address;
 * - with a domain: the companies with that domain (leads, messages, drafts and activity
 *   cascade) and their contacts;
 * - `legal_request` suppressions for the email and the domain, kept so we never contact them
 *   again (the only place their address stays, with the request itself);
 * - the request is completed last, so it is only `completed` when all of the above committed.
 * Sends nothing: staff send the confirmation themselves.
 */
export async function eraseSubject(
  db: DbOrTx,
  requestId: string,
  userId: string,
  now: Date,
): Promise<{ contactsDeleted: number; companiesDeleted: number }> {
  const run = async (tx: DbOrTx) => {
    const r = await getDataRequest(tx, requestId);
    if (!r) throw new Error('Unknown data request');
    if (r.kind !== 'erasure') throw new Error('Not an erasure request');
    if (r.status !== 'open') throw new Error('Request is not open');
    const email = r.email ? r.email.trim().toLowerCase() : null;
    const domainCompanyIds = r.domain
      ? (await tx.select({ id: company.id }).from(company).where(eq(company.domain, r.domain))).map(
          (x) => x.id,
        )
      : [];
    const conds = [
      email ? sql`lower(${contact.email}) = ${email}` : undefined,
      domainCompanyIds.length ? inArray(contact.companyId, domainCompanyIds) : undefined,
    ].filter((c) => c !== undefined);
    const contactIds = conds.length
      ? (
          await tx
            .select({ id: contact.id })
            .from(contact)
            .where(or(...conds))
        ).map((x) => x.id)
      : [];
    if (email || contactIds.length) await eraseSubjectRecords(tx, email, contactIds);
    let contactsDeleted = 0;
    if (contactIds.length) {
      const gone = await tx
        .delete(contact)
        .where(inArray(contact.id, contactIds))
        .returning({ id: contact.id });
      contactsDeleted = gone.length;
    }
    if (domainCompanyIds.length) {
      await tx.delete(company).where(inArray(company.id, domainCompanyIds));
    }
    if (email) await addSuppression(tx, { email, reason: 'legal_request' });
    if (r.domain) await addSuppression(tx, { domain: r.domain, reason: 'legal_request' });
    await completeDataRequest(tx, requestId, userId, now);
    return { contactsDeleted, companiesDeleted: domainCompanyIds.length };
  };
  const d = db as unknown as { transaction?: <T>(fn: (tx: DbOrTx) => Promise<T>) => Promise<T> };
  return d.transaction ? d.transaction(run) : run(db);
}

export async function listPolicies(db: DbOrTx): Promise<CountryPolicyView[]> {
  const rows = await db.select().from(countryPolicy).orderBy(asc(countryPolicy.country));
  return rows.map((row) => ({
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
  }));
}

/** Any edit voids the legal sign-off: reviewed_by and reviewed_at are cleared. */
export async function updatePolicy(
  db: DbOrTx,
  country: string,
  p: Partial<CountryPolicyView>,
): Promise<void> {
  const set: Partial<typeof countryPolicy.$inferInsert> = {
    reviewedBy: null,
    reviewedAt: null,
  };
  if (p.tier !== undefined) set.tier = p.tier;
  if (p.emailAllowed !== undefined) set.emailAllowed = p.emailAllowed;
  if (p.requiresConsent !== undefined) set.requiresConsent = p.requiresConsent;
  if (p.allowSoleTraders !== undefined) set.allowSoleTraders = p.allowSoleTraders;
  if (p.footerTemplateKey !== undefined) set.footerTemplateKey = p.footerTemplateKey;
  if (p.privacyNoticeUrl !== undefined) set.privacyNoticeUrl = p.privacyNoticeUrl;
  if (p.sendDays !== undefined) set.sendDays = p.sendDays;
  if (p.sendWindowLocal !== undefined) set.sendWindowLocal = p.sendWindowLocal;
  if (p.dailyCap !== undefined) set.dailyCap = p.dailyCap;
  await db
    .update(countryPolicy)
    .set(set)
    .where(eq(countryPolicy.country, country.trim().toUpperCase()));
}

export async function markPolicyReviewed(
  db: DbOrTx,
  country: string,
  userId: string,
  now: Date,
): Promise<void> {
  await db
    .update(countryPolicy)
    .set({ reviewedBy: userId, reviewedAt: now })
    .where(eq(countryPolicy.country, country.trim().toUpperCase()));
}

export async function listMailboxes(db: DbOrTx): Promise<(typeof mailbox.$inferSelect)[]> {
  return db.select().from(mailbox).orderBy(asc(mailbox.id));
}

/** Pausing keeps its reason; resuming clears it. The cap's 1..100 range is also a DB check. */
export async function updateMailbox(
  db: DbOrTx,
  id: string,
  p: {
    dailyNewContactCap?: number;
    paused?: boolean;
    pausedReason?: string | null;
    warmupStartedAt?: Date | null;
  },
): Promise<void> {
  const set: Partial<typeof mailbox.$inferInsert> = {};
  if (p.dailyNewContactCap !== undefined) set.dailyNewContactCap = p.dailyNewContactCap;
  if (p.warmupStartedAt !== undefined) set.warmupStartedAt = p.warmupStartedAt;
  if (p.paused !== undefined) {
    set.paused = p.paused;
    set.pausedReason = p.paused ? p.pausedReason?.trim() || null : null;
  } else if (p.pausedReason !== undefined) {
    set.pausedReason = p.pausedReason;
  }
  if (!Object.keys(set).length) return;
  await db.update(mailbox).set(set).where(eq(mailbox.id, id));
}

export interface HolidayView {
  /** null for a rule-based national holiday (not deletable) */
  id: string | null;
  country: string;
  date: string;
  name: string;
}

/** National (rule-based) holidays merged with the admin rows of `year`, by date. */
export async function listHolidays(
  db: DbOrTx,
  country: string,
  year: number,
): Promise<HolidayView[]> {
  const c = country.trim().toUpperCase();
  const rows = await db
    .select()
    .from(holiday)
    .where(
      and(
        eq(holiday.country, c),
        sql`${holiday.date} >= ${`${year}-01-01`} AND ${holiday.date} <= ${`${year}-12-31`}`,
      ),
    );
  const out: HolidayView[] = rows.map((r) => ({
    id: r.id,
    country: c,
    date: r.date,
    name: r.name,
  }));
  const taken = new Set(out.map((h) => h.date));
  for (const h of nationalHolidays(c, year)) {
    if (!taken.has(h.date)) out.push({ id: null, country: c, date: h.date, name: h.name });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export async function addHoliday(
  db: DbOrTx,
  h: { country: string; date: string; name: string },
  userId: string | null,
): Promise<string> {
  const country = h.country.trim().toUpperCase();
  const [row] = await db
    .insert(holiday)
    .values({ country, date: h.date, name: h.name.trim(), createdBy: userId })
    .onConflictDoUpdate({
      target: [holiday.country, holiday.date],
      set: { name: h.name.trim() },
    })
    .returning({ id: holiday.id });
  return row!.id;
}

/** Removes an admin-entered `holiday` row only; national holidays come from rules. */
export async function deleteHoliday(db: DbOrTx, id: string): Promise<void> {
  await db.delete(holiday).where(eq(holiday.id, id));
}
