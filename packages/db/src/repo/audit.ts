import { desc, eq, sql } from 'drizzle-orm';
import type { AuditSummary } from '@leadgen/core/needs';
import { audit, company, contact, lead } from '../schema';
import type { DbOrTx } from './activity';

/** Subset of SiteAnalysis (@leadgen/integrations/audit) that is stored; kept structural so db does not depend on integrations. */
export interface StoredSiteAnalysis {
  summary: AuditSummary;
  emails: { email: string; sourceUrl: string; role: boolean }[];
  socialLinks: string[];
  locationsCount: number | null;
  raw: Record<string, unknown>;
}

export async function loadAuditTarget(
  db: DbOrTx,
  leadId: string,
): Promise<{
  leadId: string;
  companyId: string;
  country: string;
  websiteUrl: string | null;
  domain: string | null;
  /** IANA zone of the company (screenshot file dates), null when unknown */
  timezone: string | null;
} | null> {
  const [row] = await db
    .select({
      leadId: lead.id,
      companyId: company.id,
      country: company.country,
      websiteUrl: company.websiteUrl,
      domain: company.domain,
      timezone: company.timezone,
    })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(eq(lead.id, leadId));
  return row ?? null;
}

/**
 * Inserts one audit row (every run keeps its history). When there is an analysis it also
 * sets company.site_language, merges social_links and sets locations_count.
 */
export async function saveAudit(
  db: DbOrTx,
  a: {
    companyId: string;
    url: string;
    status: 'ok' | 'unreachable' | 'robots_blocked' | 'error';
    pagesCrawled: number;
    analysis: StoredSiteAnalysis | null;
    screenshotKey: string | null;
    perfProvider: string | null;
    at: Date;
  },
): Promise<string> {
  const s = a.analysis?.summary ?? null;
  const [row] = await db
    .insert(audit)
    .values({
      companyId: a.companyId,
      runAt: a.at,
      url: a.url,
      status: a.status,
      pagesCrawled: a.pagesCrawled,
      lighthouse: s?.lighthouse ?? null,
      https: s?.https ?? null,
      mobileOk: s?.mobileOk ?? null,
      tech: s?.tech ?? null,
      widgets: s?.widgets ?? null,
      emailsFound: [...new Set(a.analysis?.emails.map((e) => e.email.toLowerCase()) ?? [])],
      screenshotKey: a.screenshotKey,
      raw: a.analysis ? { ...a.analysis.raw, summary: a.analysis.summary } : null,
      siteLanguage: s?.siteLanguage ?? null,
      perfProvider: a.perfProvider,
    })
    .returning({ id: audit.id });
  if (a.analysis) {
    const [co] = await db
      .select({ socialLinks: company.socialLinks, siteLanguage: company.siteLanguage })
      .from(company)
      .where(eq(company.id, a.companyId));
    const existing = Array.isArray(co?.socialLinks)
      ? (co.socialLinks as unknown[]).filter((x): x is string => typeof x === 'string')
      : [];
    const merged = [...new Set([...existing, ...a.analysis.socialLinks])];
    const set: Partial<typeof company.$inferInsert> = {};
    if (s?.siteLanguage) set.siteLanguage = s.siteLanguage;
    if (merged.length > 0) set.socialLinks = merged;
    if (a.analysis.locationsCount !== null) set.locationsCount = a.analysis.locationsCount;
    if (Object.keys(set).length > 0) {
      await db.update(company).set(set).where(eq(company.id, a.companyId));
    }
  }
  return row!.id;
}

/**
 * Inserts publicly listed business addresses (legitimate interest). An existing
 * (company, email) row has its source, role flag, mx_ok and checked_at refreshed; its
 * status and consent basis are never reset. Returns the number of rows written.
 */
export async function upsertSiteContacts(
  db: DbOrTx,
  companyId: string,
  emails: { email: string; sourceUrl: string; role: boolean; mxOk: boolean | null }[],
  at: Date,
): Promise<number> {
  const byEmail = new Map(emails.map((e) => [e.email.trim().toLowerCase(), e]));
  if (byEmail.size === 0) return 0;
  await db
    .insert(contact)
    .values(
      [...byEmail].map(([email, e]) => ({
        companyId,
        email,
        emailSourceUrl: e.sourceUrl,
        roleAddress: e.role,
        consentBasis: 'legitimate_interest' as const,
        mxOk: e.mxOk,
        checkedAt: at,
      })),
    )
    .onConflictDoUpdate({
      target: [contact.companyId, contact.email],
      set: {
        emailSourceUrl: sql`excluded.email_source_url`,
        roleAddress: sql`excluded.role_address`,
        mxOk: sql`excluded.mx_ok`,
        checkedAt: sql`excluded.checked_at`,
      },
    });
  return byEmail.size;
}

/** The newest audit that carries a parsed summary (raw.summary), or null. */
export async function latestAuditSummary(
  db: DbOrTx,
  companyId: string,
): Promise<{ auditId: string; summary: AuditSummary; runAt: Date } | null> {
  const [row] = await db
    .select({ id: audit.id, raw: audit.raw, runAt: audit.runAt })
    .from(audit)
    .where(eq(audit.companyId, companyId))
    .orderBy(desc(audit.runAt), desc(audit.id))
    .limit(1);
  const summary = (row?.raw as { summary?: AuditSummary } | null)?.summary;
  if (!row || !summary) return null;
  return { auditId: row.id, summary, runAt: row.runAt };
}

/** screenshots/<companyId>/<YYYYMMDD>.png, the date taken in the company's time zone. */
export function screenshotKeyFor(companyId: string, at: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const p = (t: string) => parts.find((x) => x.type === t)!.value;
  return `screenshots/${companyId}/${p('year')}${p('month')}${p('day')}.png`;
}
