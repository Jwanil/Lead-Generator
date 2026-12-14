// Source rows for exports (Task 34). Rows carry Places-sourced working copies together with
// their field sources; prepareExport (@leadgen/core/export) decides what may leave the app.
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { Reason } from '@leadgen/core/domain';
import type {
  CrmPreset,
  ExportFormat,
  ExportPage,
  ExportSourceRow,
  LeadFilters,
  LeadSort,
} from '@leadgen/core/export';
import {
  activity,
  campaign,
  company,
  contact,
  exportLog,
  lead,
  message,
  needSignal,
  suppression,
} from '../schema';
import type { DbOrTx } from './activity';
import { leadFilterWhere, leadOrderBy } from './leads-query';

export const EXPORT_ROW_LIMIT = 50_000;
const ACTIVITY_PER_LEAD = 100;

function reasonsOf(v: unknown): Reason[] {
  const r = v && typeof v === 'object' ? (v as { reasons?: unknown }).reasons : undefined;
  return Array.isArray(r) ? (r as Reason[]) : [];
}

function summaryOf(payload: unknown): string {
  const s =
    payload && typeof payload === 'object' ? (payload as { summary?: unknown }).summary : null;
  return typeof s === 'string' ? s : '';
}

/** The domain and every parent domain, like suppressionStatus. */
function domainsOf(email: string): string[] {
  const at = email.lastIndexOf('@');
  if (at < 0) return [];
  const labels = email
    .slice(at + 1)
    .toLowerCase()
    .split('.')
    .filter(Boolean);
  return labels.map((_, i) => labels.slice(i).join('.'));
}

export async function exportSourceRows(
  db: DbOrTx,
  r: {
    page: ExportPage;
    filters: LeadFilters;
    sort: LeadSort;
    leadId?: string;
    campaignId?: string;
    limit?: number;
  },
): Promise<ExportSourceRow[]> {
  let where = leadFilterWhere(r.filters);
  if (r.page === 'lead') {
    if (!r.leadId) return [];
    where = eq(lead.id, r.leadId);
  } else if (r.page === 'campaign') {
    if (!r.campaignId) return [];
    where = and(eq(lead.campaignId, r.campaignId), where) ?? where;
  }

  const lastContact = sql<Date | null>`(select max(coalesce(${message.sentAt}, ${message.receivedAt}))
    from ${message} where ${message.leadId} = ${lead.id})`;
  const base = await db
    .select({
      leadId: lead.id,
      companyId: company.id,
      placeId: company.placeId,
      name: company.name,
      nameSource: company.nameSource,
      phoneE164: company.phoneE164,
      phoneSource: company.phoneSource,
      addressText: company.addressText,
      addressSource: company.addressSource,
      websiteUrl: company.websiteUrl,
      websiteSource: company.websiteSource,
      country: company.country,
      city: company.city,
      grade: lead.grade,
      conversionScore: lead.conversionScore,
      fitScore: lead.fitScore,
      engagementScore: lead.engagementScore,
      explanation: lead.scoreExplanation,
      stage: lead.stage,
      campaignName: campaign.name,
      lastContactAt: lastContact,
      nextActionAt: lead.nextActionAt,
    })
    .from(lead)
    .innerJoin(company, eq(lead.companyId, company.id))
    .leftJoin(campaign, eq(lead.campaignId, campaign.id))
    .where(where)
    .orderBy(...leadOrderBy(r.sort))
    .limit(Math.min(r.limit ?? EXPORT_ROW_LIMIT, EXPORT_ROW_LIMIT));
  if (!base.length) return [];

  const leadIds = base.map((b) => b.leadId);
  const companyIds = [...new Set(base.map((b) => b.companyId))];
  const [needs, contacts, acts] = await Promise.all([
    db
      .select()
      .from(needSignal)
      .where(inArray(needSignal.leadId, leadIds))
      .orderBy(desc(needSignal.confidence)),
    db.select().from(contact).where(inArray(contact.companyId, companyIds)),
    db
      .select({
        leadId: activity.leadId,
        at: activity.at,
        type: activity.type,
        payload: activity.payload,
      })
      .from(activity)
      .where(inArray(activity.leadId, leadIds))
      .orderBy(desc(activity.at)),
  ]);

  const emails = [...new Set(contacts.map((c) => c.email.toLowerCase()))];
  const domains = [...new Set(emails.flatMap(domainsOf))];
  const conds = [
    emails.length ? inArray(suppression.email, emails) : undefined,
    domains.length ? inArray(suppression.domain, domains) : undefined,
  ].filter((c) => c !== undefined);
  const supp = conds.length
    ? await db
        .select({ email: suppression.email, domain: suppression.domain })
        .from(suppression)
        .where(or(...conds))
    : [];
  const suppEmails = new Set(supp.flatMap((s) => (s.email ? [s.email] : [])));
  const suppDomains = new Set(supp.flatMap((s) => (s.domain ? [s.domain] : [])));
  const isSuppressed = (email: string) =>
    suppEmails.has(email.toLowerCase()) || domainsOf(email).some((d) => suppDomains.has(d));

  return base.map((b) => ({
    leadId: b.leadId,
    placeId: b.placeId,
    company: {
      name: b.name,
      nameSource: b.nameSource,
      phoneE164: b.phoneE164,
      phoneSource: b.phoneSource,
      addressText: b.addressText,
      addressSource: b.addressSource,
      websiteUrl: b.websiteUrl,
      websiteSource: b.websiteSource,
      country: b.country,
      city: b.city,
    },
    grade: (b.grade as ExportSourceRow['grade']) ?? null,
    conversionScore: b.conversionScore,
    fitScore: b.fitScore,
    engagementScore: b.engagementScore,
    reasons: reasonsOf(b.explanation),
    stage: b.stage,
    needs: needs
      .filter((n) => n.leadId === b.leadId)
      .map((n) => ({ service: n.service, evidence: n.evidence, confidence: n.confidence })),
    contacts: contacts
      .filter((c) => c.companyId === b.companyId)
      .map((c) => ({
        email: c.email,
        status: c.status,
        suppressed: isSuppressed(c.email),
        roleAddress: c.roleAddress,
      })),
    campaignName: b.campaignName,
    lastContactAt: b.lastContactAt,
    nextActionAt: b.nextActionAt,
    activity: acts
      .filter((a) => a.leadId === b.leadId)
      .slice(0, ACTIVITY_PER_LEAD)
      .map((a) => ({ at: a.at, type: a.type, summary: summaryOf(a.payload) })),
  }));
}

export async function insertExportLog(
  db: DbOrTx,
  l: {
    userId: string;
    format: ExportFormat;
    page: ExportPage;
    filters: LeadFilters;
    columns: string[];
    rowCount: number;
    fileName: string;
    filePath: string | null;
    encrypted: boolean;
    crmPreset: CrmPreset | null;
  },
): Promise<string> {
  const [row] = await db.insert(exportLog).values(l).returning({ id: exportLog.id });
  return row!.id;
}
