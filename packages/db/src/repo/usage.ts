import { and, eq, gte, sql } from 'drizzle-orm';
import {
  BudgetExceededError,
  budgetKeys,
  exceededWindow,
  type ApiBudgets,
  type ApiProvider,
  type BudgetGuard,
  type UsageRecord,
  type UsageRecorder,
} from '@leadgen/core/usage';
import type { Db } from '../client';
import { apiUsage } from '../schema';
import type { DbOrTx } from './activity';
import { getApiBudgets } from './settings';

const BUDGET_CACHE_MS = 60_000;

function localParts(at: Date, timeZone: string): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

/** Milliseconds that `timeZone` is ahead of UTC at instant `at`. */
function offsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The UTC instant at which local wall time y-m-d 00:00 occurs in `timeZone`. */
function localMidnight(y: number, m: number, d: number, timeZone: string): Date {
  const wall = Date.UTC(y, m - 1, d);
  let t = wall - offsetMs(new Date(wall), timeZone);
  t = wall - offsetMs(new Date(t), timeZone); // re-evaluate across a DST change
  return new Date(t);
}

/** Local midnight (in `timeZone`) of the day containing `now`. */
function startOfLocalDay(now: Date, timeZone: string): Date {
  const { y, m, d } = localParts(now, timeZone);
  return localMidnight(y, m, d, timeZone);
}

function startOfLocalMonth(now: Date, timeZone: string): Date {
  const { y, m } = localParts(now, timeZone);
  return localMidnight(y, m, 1, timeZone);
}

export class DbUsageTracker implements UsageRecorder, BudgetGuard {
  private cache: { at: number; budgets: ApiBudgets } | null = null;

  constructor(
    private readonly db: Db,
    private readonly opts: {
      now?: () => Date;
      /** default process TZ */
      timeZone?: string;
      budgets?: () => Promise<ApiBudgets>;
    } = {},
  ) {}

  private now(): Date {
    return this.opts.now ? this.opts.now() : new Date();
  }

  private async budgets(): Promise<ApiBudgets> {
    if (this.opts.budgets) return this.opts.budgets();
    const t = Date.now();
    if (this.cache && t - this.cache.at < BUDGET_CACHE_MS) return this.cache.budgets;
    const budgets = await getApiBudgets(this.db);
    this.cache = { at: t, budgets };
    return budgets;
  }

  async record(r: UsageRecord): Promise<void> {
    await this.db.insert(apiUsage).values({
      provider: r.provider,
      endpoint: r.endpoint,
      units: r.units,
      costUsd: r.costUsd,
      at: this.now(),
      campaignId: r.campaignId ?? null,
    });
  }

  async assertWithinBudget(provider: ApiProvider, endpoint: string, units = 1): Promise<void> {
    const budgets = await this.budgets();
    const now = this.now();
    const tz = this.opts.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const dayStart = startOfLocalDay(now, tz);
    const monthStart = startOfLocalMonth(now, tz);
    for (const key of budgetKeys(provider, endpoint)) {
      const b = budgets[key];
      if (!b) continue;
      const where = and(
        eq(apiUsage.provider, provider),
        key === provider ? undefined : eq(apiUsage.endpoint, endpoint),
        gte(apiUsage.at, monthStart),
      );
      const [row] = await this.db
        .select({
          monthUnits: sql<number>`coalesce(sum(${apiUsage.units}), 0)::float8`,
          monthUsd: sql<number>`coalesce(sum(${apiUsage.costUsd}), 0)::float8`,
          dayUnits: sql<number>`coalesce(sum(${apiUsage.units}) filter (where ${apiUsage.at} >= ${dayStart.toISOString()}::timestamptz), 0)::float8`,
        })
        .from(apiUsage)
        .where(where);
      const window = exceededWindow(
        b,
        {
          dayUnits: row?.dayUnits ?? 0,
          monthUnits: row?.monthUnits ?? 0,
          monthUsd: row?.monthUsd ?? 0,
        },
        units,
      );
      if (window) throw new BudgetExceededError(provider, endpoint, window, key);
    }
  }
}

export async function usageSince(
  db: DbOrTx,
  since: Date,
): Promise<{ provider: string; endpoint: string; units: number; costUsd: number }[]> {
  return db
    .select({
      provider: apiUsage.provider,
      endpoint: apiUsage.endpoint,
      units: sql<number>`coalesce(sum(${apiUsage.units}), 0)::float8`,
      costUsd: sql<number>`coalesce(sum(${apiUsage.costUsd}), 0)::float8`,
    })
    .from(apiUsage)
    .where(gte(apiUsage.at, since))
    .groupBy(apiUsage.provider, apiUsage.endpoint)
    .orderBy(apiUsage.provider, apiUsage.endpoint);
}
