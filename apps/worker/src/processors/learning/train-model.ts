import { and, eq, notInArray, sql } from 'drizzle-orm';
import {
  MIN_CLOSED_LEADS,
  compareToRules,
  splitTrainHoldout,
  trainLogistic,
  type Metrics,
  type TrainedModel,
} from '@leadgen/core/learning';
import { lead, weeklyReport, type Db } from '@leadgen/db';
import { closedLeadRows, saveModel } from '@leadgen/db/repo/learning-data';
import type { Processor, WorkerDeps } from '../../deps';

/** Monday (UTC) of the ISO week containing `d`, as YYYY-MM-DD. */
export function isoWeekMonday(d: Date): string {
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

export type TrainingOutcome =
  | { kind: 'insufficient'; closed: number; needed: number }
  | {
      kind: 'trained';
      closed: number;
      needed: number;
      model: TrainedModel;
      nTrain: number;
      nHoldout: number;
      comparison: { model: Metrics; rules: Metrics; ship: boolean };
    };

/** Reads the closed leads and, with enough of them, trains and compares. Writes nothing. */
export async function trainAndCompare(db: Db): Promise<TrainingOutcome> {
  const rows = await closedLeadRows(db);
  if (rows.length < MIN_CLOSED_LEADS) {
    return { kind: 'insufficient', closed: rows.length, needed: MIN_CLOSED_LEADS };
  }
  const { train, holdout } = splitTrainHoldout(rows);
  const model = trainLogistic(train);
  return {
    kind: 'trained',
    closed: rows.length,
    needed: MIN_CLOSED_LEADS,
    model,
    nTrain: train.length,
    nHoldout: holdout.length,
    comparison: compareToRules(model, holdout),
  };
}

async function writeReport(db: Db, periodStart: string, payload: Record<string, unknown>) {
  await db
    .insert(weeklyReport)
    .values({ kind: 'train_model', periodStart, payload })
    .onConflictDoUpdate({
      target: [weeklyReport.kind, weeklyReport.periodStart],
      set: { payload },
    });
}

/**
 * Trains once and records the result. Too few closed leads: only a weekly_report. Otherwise
 * the model is saved (active when it ships, else rejected) and, when active, every open lead
 * is rescored with the new model. Rule scoring stays the fallback when no model is active.
 */
export async function runTraining(
  deps: Pick<WorkerDeps, 'db' | 'now' | 'enqueue' | 'logger'>,
  o: { userId?: string | null } = {},
): Promise<TrainingOutcome> {
  const outcome = await trainAndCompare(deps.db);
  const periodStart = isoWeekMonday(deps.now());
  if (outcome.kind === 'insufficient') {
    await writeReport(deps.db, periodStart, { closed: outcome.closed, needed: outcome.needed });
    deps.logger.info({ closed: outcome.closed }, 'train-model: not enough closed leads');
    return outcome;
  }
  const status = outcome.comparison.ship ? 'active' : 'rejected';
  const version = await saveModel(deps.db, {
    status,
    model: outcome.model,
    nTrain: outcome.nTrain,
    nHoldout: outcome.nHoldout,
    metrics: outcome.comparison,
    userId: o.userId ?? null,
  });
  await writeReport(deps.db, periodStart, {
    closed: outcome.closed,
    needed: outcome.needed,
    status,
    version,
    model: outcome.comparison.model,
    rules: outcome.comparison.rules,
  });
  if (status === 'active') {
    const open = await deps.db
      .select({ id: lead.id })
      .from(lead)
      .where(notInArray(lead.stage, ['won', 'lost', 'disqualified']));
    for (const l of open) {
      await deps.enqueue(
        'score',
        'lead',
        { leadId: l.id, trigger: 'config_changed' },
        { jobId: `score.model${version}.${l.id}` },
      );
    }
  }
  deps.logger.info({ version, status, closed: outcome.closed }, 'train-model: done');
  return outcome;
}

export function createTrainModelHandler(deps: WorkerDeps): Processor<'learning'> {
  return async () => {
    // Idempotent per ISO week: a retry or re-run must not save another model version.
    const periodStart = isoWeekMonday(deps.now());
    const [done] = await deps.db
      .select({ id: weeklyReport.id })
      .from(weeklyReport)
      .where(
        and(
          eq(weeklyReport.kind, 'train_model'),
          eq(weeklyReport.periodStart, periodStart),
          sql`${weeklyReport.payload} -> 'version' is not null`,
        ),
      );
    if (done) {
      deps.logger.info({ periodStart }, 'train-model: already trained this week, skipping');
      return;
    }
    await runTraining(deps);
  };
}
