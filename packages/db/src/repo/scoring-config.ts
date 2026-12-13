/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 9 implements these */
// Task 2 stub. Task 9 replaces the bodies, not the signatures.
import type { ScoringConfig } from '@leadgen/core/scoring';
import type { DbOrTx } from './activity';

/** version 0 + DEFAULT_SCORING_CONFIG when no row */
export async function getActiveScoringConfig(
  db: DbOrTx,
): Promise<{ version: number; config: ScoringConfig }> {
  throw new Error('not implemented: getActiveScoringConfig');
}

/** validates with scoringConfigSchema, inserts version max+1, activates it in one transaction */
export async function saveScoringConfig(
  db: DbOrTx,
  config: unknown,
  note: string,
  userId: string,
): Promise<number> {
  throw new Error('not implemented: saveScoringConfig');
}

export async function listScoringConfigs(
  db: DbOrTx,
): Promise<{ version: number; note: string | null; createdAt: Date; isActive: boolean }[]> {
  throw new Error('not implemented: listScoringConfigs');
}

export async function activateScoringConfig(db: DbOrTx, version: number): Promise<void> {
  throw new Error('not implemented: activateScoringConfig');
}
