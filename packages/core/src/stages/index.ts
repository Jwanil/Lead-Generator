/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 7 implements these */
// Task 2 stub. Task 7 replaces the bodies, not the signatures.
// (AGENTS.md "packages/core/stages.ts" lives at src/stages/index.ts so it is importable as
// @leadgen/core/stages.)
import type { LeadStage } from '../domain';

export type StageEvent =
  | 'qualify'
  | 'first_touch_approved'
  | 'first_touch_sent'
  | 'reply_received'
  | 'meeting_booked'
  | 'proposal_sent'
  | 'mark_won'
  | 'mark_lost'
  | 'not_interested'
  | 'unsubscribed'
  | 'disqualify'
  | 'reopen';

/** Task 7 fills in the transition table. */
export const TRANSITIONS = {} as Record<StageEvent, { from: readonly LeadStage[]; to: LeadStage }>;

/** null = event does not apply (no change) */
export function nextStage(from: LeadStage, event: StageEvent): LeadStage | null {
  throw new Error('not implemented: nextStage');
}

export class StageTransitionError extends Error {}
