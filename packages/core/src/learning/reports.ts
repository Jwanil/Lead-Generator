/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 37 implements these */
// Task 2 stub. Task 37 replaces the bodies, not the signatures.
import type { DraftKind, RejectionReason } from '../domain';

/** z defaults to 1.96 */
export function wilson(
  successes: number,
  n: number,
  z?: number,
): { rate: number; low: number; high: number } {
  throw new Error('not implemented: wilson');
}

export interface ArmStats {
  arm: string;
  sends: number;
  replies: number;
  positiveReplies: number;
}

/** winner when every arm has ≥ minSends (default 100) and the reply-rate CIs do not overlap */
export function abSummary(
  arms: ArmStats[],
  o?: { minSends?: number },
): {
  status: 'collecting' | 'no_difference' | 'winner';
  winner: string | null;
  arms: (ArmStats & { replyRate: number; ci: { low: number; high: number } })[];
} {
  throw new Error('not implemented: abSummary');
}

export interface RejectionRow {
  reason: RejectionReason;
  kind: DraftKind;
  promptVersion: string | null;
  note: string | null;
}

/** ≤ 3 notes per reason, each ≤ 200 chars */
export function rejectionSummary(rows: RejectionRow[]): {
  total: number;
  byReason: Record<RejectionReason, number>;
  byPromptVersion: Record<string, number>;
  examples: { reason: RejectionReason; note: string }[];
} {
  throw new Error('not implemented: rejectionSummary');
}

/** YYYY-MM-DD of the Monday */
export function isoWeekStart(d: Date, tz: string): string {
  throw new Error('not implemented: isoWeekStart');
}
