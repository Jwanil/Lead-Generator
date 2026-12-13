/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 36 implements these */
// Task 2 stub. Task 36 replaces the bodies, not the signatures. Declared (not `export {}`)
// because Task 37's learning router, built in the same wave, reads closedLeadCount.
import type { TrainedModel, TrainingRow } from '@leadgen/core/learning';
import type { DbOrTx } from './activity';

/** won = 1, lost = 0; disqualified and unsubscribe/complaint losses excluded */
export async function closedLeadRows(db: DbOrTx): Promise<TrainingRow[]> {
  throw new Error('not implemented: closedLeadRows');
}

/** version max+1; previous active → 'candidate' */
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
  throw new Error('not implemented: saveModel');
}

export async function closedLeadCount(db: DbOrTx): Promise<number> {
  throw new Error('not implemented: closedLeadCount');
}
