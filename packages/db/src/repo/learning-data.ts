import { and, desc, eq, inArray, isNull, max, or, sql } from 'drizzle-orm';
import { FEATURE_KEYS, type TrainedModel, type TrainingRow } from '@leadgen/core/learning';
import type { ConversionFeatures } from '@leadgen/core/scoring';
import { conversionModel, lead, scoreEvent } from '../schema';
import type { DbOrTx } from './activity';
import { inTx } from './needs';

/** Losses that say nothing about fit: the lead asked not to be contacted. */
const EXCLUDED_LOST_REASONS = ['unsubscribed', 'complaint'];

/** won, or lost for a reason other than unsubscribe/complaint; features must have been saved. */
const closedFilter = () =>
  and(
    or(
      eq(lead.stage, 'won'),
      and(
        eq(lead.stage, 'lost'),
        or(
          isNull(lead.lostReason),
          sql`${lead.lostReason} not in (${sql.join(
            EXCLUDED_LOST_REASONS.map((r) => sql`${r}`),
            sql`, `,
          )})`,
        ),
      ),
    ),
    sql`${lead.scoreExplanation} -> 'features' is not null`,
  );

function parseFeatures(raw: unknown): ConversionFeatures | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const k of FEATURE_KEYS) {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    out[k] = v;
  }
  return out as unknown as ConversionFeatures;
}

/**
 * won = 1, lost = 0; disqualified and unsubscribe/complaint losses excluded. Features come
 * from the lead's latest score_explanation. rulesProbability is the rules conversion / 100:
 * the latest score_event written without a model, else the lead's conversion score.
 */
export async function closedLeadRows(db: DbOrTx): Promise<TrainingRow[]> {
  const leads = await db
    .select({
      id: lead.id,
      stage: lead.stage,
      conversion: lead.conversionScore,
      explanation: lead.scoreExplanation,
    })
    .from(lead)
    .where(closedFilter())
    .orderBy(lead.createdAt, lead.id);
  if (leads.length === 0) return [];
  const events = await db
    .select({ leadId: scoreEvent.leadId, conversion: scoreEvent.conversion })
    .from(scoreEvent)
    .where(
      and(
        inArray(
          scoreEvent.leadId,
          leads.map((l) => l.id),
        ),
        isNull(scoreEvent.modelVersion),
      ),
    )
    .orderBy(desc(scoreEvent.at), desc(scoreEvent.id));
  const rulesConversion = new Map<string, number>();
  for (const e of events) {
    if (e.conversion !== null && !rulesConversion.has(e.leadId)) {
      rulesConversion.set(e.leadId, e.conversion);
    }
  }

  const rows: TrainingRow[] = [];
  for (const l of leads) {
    const features = parseFeatures((l.explanation as { features?: unknown } | null)?.features);
    const conversion = rulesConversion.get(l.id) ?? l.conversion;
    if (!features || conversion === null || conversion === undefined) continue;
    rows.push({
      leadId: l.id,
      features,
      won: l.stage === 'won' ? 1 : 0,
      rulesProbability: conversion / 100,
    });
  }
  return rows;
}

/** Same rows as closedLeadRows would offer, counted without reading them. */
export async function closedLeadCount(db: DbOrTx): Promise<number> {
  return (await closedLeadRows(db)).length;
}

/** version max+1; a new active model demotes the previous active to 'candidate' */
export async function saveModel(
  db: DbOrTx,
  m: {
    status: 'active' | 'rejected';
    model: TrainedModel;
    nTrain: number;
    nHoldout: number;
    metrics: unknown;
    userId: string | null;
  },
): Promise<number> {
  return inTx(db, async (tx) => {
    // Serialise concurrent trainings so versions stay unique.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('conversion_model.save'))`);
    const [top] = await tx.select({ v: max(conversionModel.version) }).from(conversionModel);
    const version = (top?.v ?? 0) + 1;
    if (m.status === 'active') {
      await tx
        .update(conversionModel)
        .set({ status: 'candidate' })
        .where(eq(conversionModel.status, 'active'));
    }
    await tx.insert(conversionModel).values({
      version,
      status: m.status,
      nTrain: m.nTrain,
      nHoldout: m.nHoldout,
      features: m.model.features,
      coefficients: m.model.coefficients,
      intercept: m.model.intercept,
      metrics: m.metrics,
      createdBy: m.userId,
    });
    return version;
  });
}
