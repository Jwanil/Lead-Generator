import { API_PROVIDERS, DEFAULT_API_BUDGETS } from '@leadgen/core/usage';

export type Budget = {
  dailyUnits: number | null;
  monthlyUnits: number | null;
  monthlyUsd: number | null;
};
export const BUDGET_FIELDS = ['dailyUnits', 'monthlyUnits', 'monthlyUsd'] as const;
export type BudgetField = (typeof BUDGET_FIELDS)[number];
export type BudgetDraft = Record<string, Record<BudgetField, string>>;

/**
 * Every key an admin can set a budget on: each known provider, the endpoint keys the defaults
 * name, any stored key and any key that already has usage. Sorted, so a fresh install lists
 * all providers (blank = no limit) instead of only rows that already exist.
 */
export function budgetKeys(
  stored: Record<string, Budget>,
  usage: { provider: string; endpoint: string }[],
): string[] {
  const keys = new Set<string>([
    ...API_PROVIDERS,
    ...Object.keys(DEFAULT_API_BUDGETS),
    ...Object.keys(stored),
    ...usage.map((u) => `${u.provider}:${u.endpoint}`),
  ]);
  return [...keys].sort();
}

/** Blank string = no limit. */
export function initialDraft(
  stored: Record<string, Budget>,
  usage: { provider: string; endpoint: string }[],
): BudgetDraft {
  return Object.fromEntries(
    budgetKeys(stored, usage).map((k) => [
      k,
      Object.fromEntries(
        BUDGET_FIELDS.map((f) => [f, stored[k]?.[f] == null ? '' : String(stored[k]![f])]),
      ) as Record<BudgetField, string>,
    ]),
  );
}

/** Rows with every box blank are left out: a key with no entry is unlimited. */
export function draftToBudgets(draft: BudgetDraft): Record<string, Budget> {
  const num = (s: string) => (s.trim() === '' ? null : Number(s));
  const out: Record<string, Budget> = {};
  for (const [k, v] of Object.entries(draft)) {
    const b = {
      dailyUnits: num(v.dailyUnits),
      monthlyUnits: num(v.monthlyUnits),
      monthlyUsd: num(v.monthlyUsd),
    };
    if (b.dailyUnits === null && b.monthlyUnits === null && b.monthlyUsd === null) continue;
    out[k] = b;
  }
  return out;
}
