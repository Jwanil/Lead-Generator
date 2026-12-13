/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 9 implements this */
// Task 2 stub. Task 9 replaces the bodies, not the signatures. The constructor already works,
// so the worker and web runtime can build a DbUsageTracker before Task 9 lands (fake
// providers never call it).
import type {
  ApiBudgets,
  ApiProvider,
  BudgetGuard,
  UsageRecord,
  UsageRecorder,
} from '@leadgen/core/usage';
import type { Db } from '../client';
import type { DbOrTx } from './activity';

export class DbUsageTracker implements UsageRecorder, BudgetGuard {
  constructor(
    private readonly db: Db,
    private readonly opts: {
      now?: () => Date;
      /** default process TZ */
      timeZone?: string;
      budgets?: () => Promise<ApiBudgets>;
    } = {},
  ) {}

  async record(r: UsageRecord): Promise<void> {
    throw new Error('not implemented: DbUsageTracker.record');
  }

  async assertWithinBudget(provider: ApiProvider, endpoint: string, units?: number): Promise<void> {
    throw new Error('not implemented: DbUsageTracker.assertWithinBudget');
  }
}

export async function usageSince(
  db: DbOrTx,
  since: Date,
): Promise<{ provider: string; endpoint: string; units: number; costUsd: number }[]> {
  throw new Error('not implemented: usageSince');
}
