/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 4 implements these */
// Task 2 stub. Task 4 replaces the bodies, not the signatures.
import type { NeedService, SizeBand } from '../domain';
import type { AnalyzeNeedsOutput, Fact } from '../llm-contracts';
import type { NeedRuleInput, NeedSignal } from './types';

export * from './types';

export function runNeedRules(i: NeedRuleInput): NeedSignal[] {
  throw new Error('not implemented: runNeedRules');
}

/**
 * one per service, max confidence, sorted desc.
 * Implemented in Task 2 (not a stub): Task 5's fitScore calls it in the same wave as Task 4.
 * Task 4 may refine it but must keep this behaviour.
 */
export function mergeNeeds(signals: NeedSignal[]): NeedSignal[] {
  const best = new Map<NeedService, NeedSignal>();
  for (const s of signals) {
    const cur = best.get(s.service);
    if (!cur || s.confidence > cur.confidence) best.set(s.service, s);
  }
  return [...best.values()].sort((a, b) => b.confidence - a.confidence);
}

export function buildFacts(
  i: NeedRuleInput,
  rule: NeedSignal[],
  extra: { reviewSnippets: string[]; openingHours: string | null },
): Fact[] {
  throw new Error('not implemented: buildFacts');
}

export function validateLlmNeeds(
  out: AnalyzeNeedsOutput,
  facts: Fact[],
): {
  kept: NeedSignal[];
  dropped: { service: NeedService; reason: 'no_refs' | 'unknown_ref' | 'empty_evidence' }[];
} {
  throw new Error('not implemented: validateLlmNeeds');
}

/** found when any confidence >= 0.5 */
export function needsStatus(merged: NeedSignal[]): 'found' | 'no_clear_need' {
  throw new Error('not implemented: needsStatus');
}

export function sizeBandFrom(reviewCount: number | null, llm: SizeBand | null): SizeBand | null {
  throw new Error('not implemented: sizeBandFrom');
}

export function countSlowResponseMentions(snippets: string[]): number {
  throw new Error('not implemented: countSlowResponseMentions');
}
