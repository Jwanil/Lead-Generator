// Learning-loop reports (Task 37): per-arm reply stats for a prompt experiment, the drafts a
// person rejected, and the weekly_report upsert. Read-only apart from weekly_report.
import { and, desc, eq, gte, isNotNull, like, lt, sql } from 'drizzle-orm';
import type { RejectionRow, ArmStats } from '@leadgen/core/learning';
import { conversionModel, draft, experiment, weeklyReport } from '../schema';
import type { DbOrTx } from './activity';

/** A reply counts when it arrives within this many days of the first touch. */
export const REPLY_WINDOW_DAYS = 14;
const POSITIVE_INTENTS = ['interested', 'meeting_request'];

/**
 * First touches sent per arm (the draft's prompt_version) in one experiment. A lead replied
 * when it has a real inbound message (not a bounce, not an automatic reply) within 14 days of
 * the first touch and no later than `now`; positive when the classifier read it as interested
 * or a meeting request.
 */
export async function armStats(db: DbOrTx, experimentKey: string, now: Date): Promise<ArmStats[]> {
  const res = await db.execute(sql`
    WITH touch AS (
      SELECT d.prompt_version AS arm, d.lead_id, min(m.sent_at) AS at
      FROM draft d JOIN message m ON m.draft_id = d.id AND m.direction = 'out'
      WHERE d.experiment_key = ${experimentKey} AND d.kind = 'first_touch'
        AND d.status = 'sent' AND d.prompt_version IS NOT NULL AND m.sent_at IS NOT NULL
      GROUP BY d.id, d.prompt_version, d.lead_id
    )
    SELECT t.arm AS arm,
      count(*)::int AS sends,
      (count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM message i WHERE i.lead_id = t.lead_id AND i.direction = 'in'
          AND NOT i.is_bounce AND NOT i.is_auto_reply
          AND coalesce(i.received_at, i.sent_at) > t.at
          AND coalesce(i.received_at, i.sent_at) <= LEAST(t.at + make_interval(days => ${REPLY_WINDOW_DAYS}), ${now.toISOString()}::timestamptz)
      )))::int AS replies,
      (count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM message i WHERE i.lead_id = t.lead_id AND i.direction = 'in'
          AND NOT i.is_bounce AND NOT i.is_auto_reply
          AND coalesce(i.received_at, i.sent_at) > t.at
          AND coalesce(i.received_at, i.sent_at) <= LEAST(t.at + make_interval(days => ${REPLY_WINDOW_DAYS}), ${now.toISOString()}::timestamptz)
          AND i.classification->>'intent' IN (${sql.join(
            POSITIVE_INTENTS.map((p) => sql`${p}`),
            sql`, `,
          )})
      )))::int AS positive
    FROM touch t GROUP BY t.arm ORDER BY t.arm`);
  return (res.rows as { arm: string; sends: number; replies: number; positive: number }[]).map(
    (r) => ({
      arm: r.arm,
      sends: r.sends,
      replies: r.replies,
      positiveReplies: r.positive,
    }),
  );
}

/** Drafts a person rejected in [from, to): review_note does not start with 'system:'. */
export async function rejectionsBetween(db: DbOrTx, from: Date, to: Date): Promise<RejectionRow[]> {
  const rows = await db
    .select({
      reason: draft.rejectionReason,
      kind: draft.kind,
      promptVersion: draft.promptVersion,
      note: draft.reviewNote,
    })
    .from(draft)
    .where(
      and(
        eq(draft.status, 'rejected'),
        isNotNull(draft.rejectionReason),
        gte(draft.updatedAt, from),
        lt(draft.updatedAt, to),
        sql`coalesce(${draft.reviewNote}, '') NOT LIKE 'system:%'`,
      ),
    );
  return rows.map((r) => ({ ...r, reason: r.reason! }));
}

/** One row per (kind, period_start); a re-run replaces the payload. */
export async function upsertWeeklyReport(
  db: DbOrTx,
  kind: string,
  periodStart: string,
  payload: unknown,
): Promise<void> {
  await db
    .insert(weeklyReport)
    .values({ kind, periodStart, payload })
    .onConflictDoUpdate({
      target: [weeklyReport.kind, weeklyReport.periodStart],
      set: { payload },
    });
}

export async function runningExperiments(db: DbOrTx) {
  return db.select().from(experiment).where(eq(experiment.status, 'running'));
}

export async function listExperiments(db: DbOrTx) {
  return db.select().from(experiment).orderBy(desc(experiment.startedAt));
}

/** The running experiment for a prompt, if any (at most one may run per prompt). */
export async function runningExperimentFor(db: DbOrTx, promptName: string) {
  const [row] = await db
    .select()
    .from(experiment)
    .where(and(eq(experiment.promptName, promptName), eq(experiment.status, 'running')))
    .limit(1);
  return row ?? null;
}

export async function experimentByKey(db: DbOrTx, key: string) {
  const [row] = await db.select().from(experiment).where(eq(experiment.key, key)).limit(1);
  return row ?? null;
}

export async function insertExperiment(
  db: DbOrTx,
  e: { key: string; promptName: string; arms: string[]; userId: string | null },
): Promise<void> {
  await db
    .insert(experiment)
    .values({ key: e.key, promptName: e.promptName, arms: e.arms, createdBy: e.userId });
}

/** Marks a running experiment stopped; false when it was not running. */
export async function stopExperimentByKey(db: DbOrTx, key: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(experiment)
    .set({ status: 'stopped', stoppedAt: now })
    .where(and(eq(experiment.key, key), eq(experiment.status, 'running')))
    .returning({ id: experiment.id });
  return rows.length > 0;
}

export async function listWeeklyReports(db: DbOrTx, o: { kind?: string; limit: number }) {
  return db
    .select()
    .from(weeklyReport)
    .where(o.kind ? like(weeklyReport.kind, `${o.kind}%`) : undefined)
    .orderBy(desc(weeklyReport.periodStart), desc(weeklyReport.createdAt))
    .limit(o.limit);
}

export async function listModels(db: DbOrTx) {
  return db
    .select({
      id: conversionModel.id,
      version: conversionModel.version,
      status: conversionModel.status,
      trainedAt: conversionModel.trainedAt,
      nTrain: conversionModel.nTrain,
      nHoldout: conversionModel.nHoldout,
      metrics: conversionModel.metrics,
    })
    .from(conversionModel)
    .orderBy(desc(conversionModel.version));
}
