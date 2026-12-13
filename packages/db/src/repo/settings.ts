import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_API_BUDGETS, type ApiBudgets } from '@leadgen/core/usage';
import { appSetting } from '../schema';
import type { DbOrTx } from './activity';

/** The stored value when it parses with `schema`, else `fallback`. */
export async function getSetting<T>(
  db: DbOrTx,
  key: string,
  schema: z.ZodType<T>,
  fallback: T,
): Promise<T> {
  const [row] = await db.select().from(appSetting).where(eq(appSetting.key, key));
  if (!row) return fallback;
  const parsed = schema.safeParse(row.value);
  return parsed.success ? parsed.data : fallback;
}

export async function setSetting(
  db: DbOrTx,
  key: string,
  value: unknown,
  userId: string | null,
): Promise<void> {
  const now = new Date();
  await db
    .insert(appSetting)
    .values({ key, value, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({
      target: appSetting.key,
      set: { value, updatedBy: userId, updatedAt: now },
    });
}

const killSwitchSchema = z.object({ engaged: z.boolean() });

export async function getKillSwitch(db: DbOrTx): Promise<boolean> {
  return (await getSetting(db, 'kill_switch', killSwitchSchema, { engaged: false })).engaged;
}

export async function setKillSwitch(db: DbOrTx, engaged: boolean, userId: string): Promise<void> {
  await setSetting(db, 'kill_switch', { engaged }, userId);
}

const budgetSchema = z.record(
  z.string(),
  z.object({
    dailyUnits: z.number().nullable(),
    monthlyUnits: z.number().nullable(),
    monthlyUsd: z.number().nullable(),
  }),
);

export async function getApiBudgets(db: DbOrTx): Promise<ApiBudgets> {
  return getSetting(db, 'api_budgets', budgetSchema, DEFAULT_API_BUDGETS);
}
