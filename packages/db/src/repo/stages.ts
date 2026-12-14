// The only writer of lead.stage (AGENTS: stage changes go through applyStageEvent).
import { eq, sql } from 'drizzle-orm';
import { ACTIVITY_TYPES, type LeadStage } from '@leadgen/core/domain';
import { nextStage, StageTransitionError, type StageEvent } from '@leadgen/core/stages';
import { lead } from '../schema';
import { recordActivity, type DbOrTx } from './activity';

type Result = { changed: boolean; from: LeadStage; to: LeadStage };

export async function applyStageEvent(
  db: DbOrTx,
  a: {
    leadId: string;
    event: StageEvent;
    actor: 'system' | 'user' | 'llm';
    userId?: string;
    reason?: string;
    strict?: boolean;
  },
): Promise<Result> {
  const run = async (tx: DbOrTx): Promise<Result> => {
    const [row] = await tx
      .select({ stage: lead.stage })
      .from(lead)
      .where(eq(lead.id, a.leadId))
      .for('update');
    if (!row) throw new Error(`lead not found: ${a.leadId}`);
    const from = row.stage;
    const to = nextStage(from, a.event);
    if (to === null) {
      if (a.strict) {
        throw new StageTransitionError(`event ${a.event} does not apply to stage ${from}`);
      }
      return { changed: false, from, to: from };
    }
    await tx
      .update(lead)
      .set({
        stage: to,
        stageChangedAt: sql`now()`,
        updatedAt: sql`now()`,
        ...(to === 'lost' && a.reason !== undefined ? { lostReason: a.reason } : {}),
        ...(to === 'disqualified' && a.reason !== undefined
          ? { disqualifiedReason: a.reason }
          : {}),
      })
      .where(eq(lead.id, a.leadId));
    await recordActivity(tx, {
      leadId: a.leadId,
      actor: a.actor,
      type: ACTIVITY_TYPES.stageChanged,
      payload: { from, to, event: a.event, ...(a.userId ? { userId: a.userId } : {}) },
    });
    return { changed: true, from, to };
  };
  // Already inside a transaction: the row lock holds until the caller commits.
  if ('rollback' in db) return run(db);
  return (db as Exclude<DbOrTx, { rollback: unknown }>).transaction((tx) => run(tx));
}
