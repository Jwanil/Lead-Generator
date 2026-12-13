/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 7 implements this */
// Task 2 stub. Task 7 replaces the body, not the signature. Nothing else writes lead.stage.
import type { LeadStage } from '@leadgen/core/domain';
import type { StageEvent } from '@leadgen/core/stages';
import type { DbOrTx } from './activity';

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
): Promise<{ changed: boolean; from: LeadStage; to: LeadStage }> {
  throw new Error('not implemented: applyStageEvent');
}
