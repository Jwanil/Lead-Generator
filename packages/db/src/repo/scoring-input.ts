import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';
import type { Grade, SizeBand } from '@leadgen/core/domain';
import type { NeedSignal } from '@leadgen/core/needs';
import {
  engagementEventsFromClassification,
  type EngagementEvent,
  type Reachability,
  type ScoreResult,
  type ScoringInput,
} from '@leadgen/core/scoring';
import {
  activity,
  audit,
  campaign,
  company,
  contact,
  conversionModel,
  lead,
  message,
  needSignal,
  scoreEvent,
} from '../schema';
import type { DbOrTx } from './activity';
import { inTx, summaryFromRaw, type LeadAnalysis } from './needs';

export type ScoreTrigger =
  | 'needs_analyzed'
  | 'reply'
  | 'sequence_exhausted'
  | 'config_changed'
  | 'manual'
  | 'bounce'
  | 'meeting';

const COMPETITOR_CATEGORIES = [
  'marketing_agency',
  'web_designer',
  'software_company',
  'advertising_agency',
];

export async function buildScoringInput(
  db: DbOrTx,
  leadId: string,
): Promise<{ input: ScoringInput; country: string; prevGrade: Grade | null } | null> {
  const [row] = await db
    .select({
      companyId: company.id,
      companyName: company.name,
      country: company.country,
      category: company.category,
      cityTier: company.cityTier,
      sizeBand: company.sizeBand,
      locationsCount: company.locationsCount,
      phone: company.phoneE164,
      placeTypes: campaign.placeTypes,
      grade: lead.grade,
      analysis: lead.analysis,
    })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .leftJoin(campaign, eq(campaign.id, lead.campaignId))
    .where(eq(lead.id, leadId));
  if (!row) return null;

  const needRows = await db
    .select()
    .from(needSignal)
    .where(eq(needSignal.leadId, leadId))
    .orderBy(asc(needSignal.createdAt));
  const needs: NeedSignal[] = needRows.map((n) => ({
    service: n.service,
    evidence: n.evidence,
    confidence: n.confidence,
    source: n.source,
    ...(n.ruleKey ? { ruleKey: n.ruleKey } : {}),
    ...(n.evidenceRefs.length ? { evidenceRefs: n.evidenceRefs } : {}),
  }));

  const contacts = await db
    .select({ roleAddress: contact.roleAddress })
    .from(contact)
    .where(and(eq(contact.companyId, row.companyId), eq(contact.status, 'active')));
  const [a] = await db
    .select({ raw: audit.raw })
    .from(audit)
    .where(eq(audit.companyId, row.companyId))
    .orderBy(desc(audit.runAt))
    .limit(1);
  const summary = a ? summaryFromRaw(a.raw) : null;
  const reachability: Reachability = contacts.some((c) => c.roleAddress)
    ? 'role_email'
    : contacts.length > 0
      ? 'personal_email'
      : summary?.contact?.contactFormUrl
        ? 'contact_form'
        : row.phone
          ? 'phone_only'
          : 'none';

  const inbound = await db
    .select({
      id: message.id,
      classification: message.classification,
      receivedAt: message.receivedAt,
      sentAt: message.sentAt,
    })
    .from(message)
    .where(
      and(
        eq(message.leadId, leadId),
        eq(message.direction, 'in'),
        eq(message.isBounce, false),
        eq(message.isAutoReply, false),
      ),
    )
    .orderBy(asc(message.receivedAt));
  const engagementEvents: EngagementEvent[] = inbound.flatMap((m) =>
    m.classification
      ? engagementEventsFromClassification(
          m.classification as ClassifyReplyOutput,
          m.receivedAt ?? m.sentAt ?? new Date(0),
          m.id,
        )
      : [],
  );

  const [exhausted] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(activity)
    .where(and(eq(activity.leadId, leadId), eq(activity.type, 'sequence.exhausted')));

  const analysis = row.analysis as Partial<LeadAnalysis> | null;
  return {
    country: row.country,
    prevGrade: (row.grade as Grade | null) ?? null,
    input: {
      country: row.country,
      companyName: row.companyName,
      category: row.category,
      placeTypes: row.placeTypes ?? [],
      cityTier: row.cityTier,
      needs,
      sizeBand: (row.sizeBand as SizeBand | null) ?? null,
      locationsCount: row.locationsCount,
      reachability,
      digitalMaturity: analysis?.digitalMaturity ?? null,
      flags: {
        franchiseOfChain: (row.locationsCount ?? 0) >= 10,
        competitorAgency: COMPETITOR_CATEGORIES.includes((row.category ?? '').toLowerCase()),
      },
      hasReply: inbound.length > 0,
      engagementEvents,
      sequenceExhausted: (exhausted?.n ?? 0) > 0,
    },
  };
}

export async function activeConversionModelRow(db: DbOrTx): Promise<{
  version: number;
  features: string[];
  coefficients: Record<string, number>;
  intercept: number;
} | null> {
  const [m] = await db.select().from(conversionModel).where(eq(conversionModel.status, 'active'));
  if (!m) return null;
  return {
    version: m.version,
    features: m.features,
    coefficients: (m.coefficients ?? {}) as Record<string, number>,
    intercept: m.intercept ?? 0,
  };
}

/** Lead score columns, score_event and the score.updated activity, in one transaction. */
export async function saveScore(
  db: DbOrTx,
  a: {
    leadId: string;
    result: ScoreResult;
    configVersion: number;
    trigger: ScoreTrigger;
    dealBand: string | null;
  },
): Promise<void> {
  const r = a.result;
  const version = `${r.scoringVersion}+c${a.configVersion}`;
  await inTx(db, async (tx) => {
    const [prev] = await tx
      .select({ grade: lead.grade })
      .from(lead)
      .where(eq(lead.id, a.leadId))
      .for('update');
    await tx
      .update(lead)
      .set({
        fitScore: r.fit,
        engagementScore: r.engagement,
        conversionScore: r.conversion,
        grade: r.grade,
        scoringVersion: version,
        scoreExplanation: {
          reasons: r.reasons,
          allReasons: r.allReasons,
          features: r.features,
          dealBand: a.dealBand,
          scoringVersion: r.scoringVersion,
          configVersion: a.configVersion,
        },
        updatedAt: new Date(),
      })
      .where(eq(lead.id, a.leadId));
    await tx.insert(scoreEvent).values({
      leadId: a.leadId,
      fit: r.fit,
      engagement: r.engagement,
      conversion: r.conversion,
      grade: r.grade,
      reasons: r.reasons,
      scoringVersion: version,
      trigger: a.trigger,
      modelVersion: r.modelVersion,
    });
    await tx.insert(activity).values({
      leadId: a.leadId,
      actor: 'system',
      type: 'score.updated',
      payload: { from: prev?.grade ?? null, to: r.grade },
    });
  });
}
