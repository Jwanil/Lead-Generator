import { desc, eq } from 'drizzle-orm';
import type { NeedService, SizeBand } from '@leadgen/core/domain';
import type { AuditSummary, NeedSignal } from '@leadgen/core/needs';
import type { Db } from '../client';
import { audit, campaign, company, lead, needSignal } from '../schema';
import type { DbOrTx } from './activity';

export interface NeedsTarget {
  leadId: string;
  companyId: string;
  placeId: string | null;
  country: string;
  category: string | null;
  placeTypes: string[];
  websiteUrl: string | null;
  locationsCount: number | null;
  audit: AuditSummary | null;
}

/** Stored in lead.analysis. Holds our own derived values only, never Places content. */
export interface LeadAnalysis {
  bestAngle: string | null;
  digitalMaturity: 1 | 2 | 3 | 4 | 5 | null;
  businessSizeEstimate: SizeBand | null;
  doNotContactReason: string | null;
  dropped: { service: NeedService; reason: string }[];
  llm: 'ok' | 'failed' | 'skipped';
  model: string | null;
  provider: string | null;
  promptVersion: string | null;
  analyzedAt: string;
}

/** Run `fn` in a transaction: reuses `db` when it already is one. */
export async function inTx<T>(db: DbOrTx, fn: (tx: DbOrTx) => Promise<T>): Promise<T> {
  return 'transaction' in db ? (db as Db).transaction((tx) => fn(tx)) : fn(db);
}

/** The AuditSummary the audit worker keeps in audit.raw.summary (latest run), or null. */
export function summaryFromRaw(raw: unknown): AuditSummary | null {
  const s = (raw as { summary?: unknown } | null)?.summary;
  if (!s || typeof s !== 'object' || typeof (s as { status?: unknown }).status !== 'string') {
    return null;
  }
  return s as AuditSummary;
}

export async function loadNeedsTarget(db: DbOrTx, leadId: string): Promise<NeedsTarget | null> {
  const [row] = await db
    .select({
      companyId: company.id,
      placeId: company.placeId,
      country: company.country,
      category: company.category,
      websiteUrl: company.websiteUrl,
      locationsCount: company.locationsCount,
      placeTypes: campaign.placeTypes,
    })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .leftJoin(campaign, eq(campaign.id, lead.campaignId))
    .where(eq(lead.id, leadId));
  if (!row) return null;
  const [a] = await db
    .select({ raw: audit.raw })
    .from(audit)
    .where(eq(audit.companyId, row.companyId))
    .orderBy(desc(audit.runAt))
    .limit(1);
  return {
    leadId,
    companyId: row.companyId,
    placeId: row.placeId,
    country: row.country,
    category: row.category,
    placeTypes: row.placeTypes ?? [],
    websiteUrl: row.websiteUrl,
    locationsCount: row.locationsCount,
    audit: a ? summaryFromRaw(a.raw) : null,
  };
}

/** Replaces the lead's need_signal rows, sets needs_status/analysis and the size band, atomically. */
export async function saveNeeds(
  db: DbOrTx,
  a: {
    leadId: string;
    companyId: string;
    needs: NeedSignal[];
    status: 'found' | 'no_clear_need';
    analysis: LeadAnalysis;
    sizeBand: SizeBand | null;
  },
): Promise<void> {
  await inTx(db, async (tx) => {
    await tx.delete(needSignal).where(eq(needSignal.leadId, a.leadId));
    if (a.needs.length > 0) {
      await tx.insert(needSignal).values(
        a.needs.map((n) => ({
          leadId: a.leadId,
          service: n.service,
          evidence: n.evidence,
          confidence: n.confidence,
          source: n.source,
          ruleKey: n.ruleKey ?? null,
          evidenceRefs: n.evidenceRefs ?? [],
        })),
      );
    }
    await tx
      .update(lead)
      .set({ needsStatus: a.status, analysis: a.analysis, updatedAt: new Date() })
      .where(eq(lead.id, a.leadId));
    if (a.sizeBand) {
      await tx.update(company).set({ sizeBand: a.sizeBand }).where(eq(company.id, a.companyId));
    }
  });
}
