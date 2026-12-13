/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 6 implements these */
// Task 2 stub. Task 6 replaces the bodies, not the signatures. Suppression rows are only ever
// inserted (hard rule; a DB trigger rejects UPDATE, DELETE and TRUNCATE).
import type { SuppressionReason } from '@leadgen/core/domain';
import type { DbOrTx } from './activity';

export async function suppressionStatus(
  db: DbOrTx,
  email: string,
): Promise<{ email: boolean; domain: boolean }> {
  throw new Error('not implemented: suppressionStatus');
}

/** lower-cases; skips an identical existing row */
export async function addSuppression(
  db: DbOrTx,
  s: { email?: string; domain?: string; reason: SuppressionReason },
): Promise<void> {
  throw new Error('not implemented: addSuppression');
}
