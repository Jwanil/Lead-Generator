import { desc, eq, sql } from 'drizzle-orm';
import {
  DEFAULT_SCORING_CONFIG,
  scoringConfigSchema,
  type ScoringConfig,
} from '@leadgen/core/scoring';
import type { Db } from '../client';
import { scoringConfig } from '../schema';
import type { DbOrTx } from './activity';

/** Run `fn` in a transaction: reuses `db` when it already is one. */
async function inTx<T>(db: DbOrTx, fn: (tx: DbOrTx) => Promise<T>): Promise<T> {
  return 'transaction' in db ? (db as Db).transaction((tx) => fn(tx)) : fn(db);
}

/** version 0 + DEFAULT_SCORING_CONFIG when no row */
export async function getActiveScoringConfig(
  db: DbOrTx,
): Promise<{ version: number; config: ScoringConfig }> {
  const [row] = await db.select().from(scoringConfig).where(eq(scoringConfig.isActive, true));
  if (!row) return { version: 0, config: DEFAULT_SCORING_CONFIG };
  return { version: row.version, config: scoringConfigSchema.parse(row.config) };
}

/** validates with scoringConfigSchema, inserts version max+1, activates it in one transaction */
export async function saveScoringConfig(
  db: DbOrTx,
  config: unknown,
  note: string,
  userId: string,
): Promise<number> {
  const parsed = scoringConfigSchema.parse(config);
  return inTx(db, async (tx) => {
    await tx.execute(sql`LOCK TABLE scoring_config IN SHARE ROW EXCLUSIVE MODE`);
    const [maxRow] = await tx
      .select({ max: sql<number>`coalesce(max(${scoringConfig.version}), 0)::int` })
      .from(scoringConfig);
    const version = (maxRow?.max ?? 0) + 1;
    await tx.update(scoringConfig).set({ isActive: false }).where(eq(scoringConfig.isActive, true));
    await tx
      .insert(scoringConfig)
      .values({ version, config: parsed, note, isActive: true, createdBy: userId });
    return version;
  });
}

export async function listScoringConfigs(
  db: DbOrTx,
): Promise<{ version: number; note: string | null; createdAt: Date; isActive: boolean }[]> {
  return db
    .select({
      version: scoringConfig.version,
      note: scoringConfig.note,
      createdAt: scoringConfig.createdAt,
      isActive: scoringConfig.isActive,
    })
    .from(scoringConfig)
    .orderBy(desc(scoringConfig.version));
}

export async function activateScoringConfig(db: DbOrTx, version: number): Promise<void> {
  await inTx(db, async (tx) => {
    const [row] = await tx.select().from(scoringConfig).where(eq(scoringConfig.version, version));
    if (!row) throw new Error(`Scoring config version ${version} does not exist`);
    await tx.update(scoringConfig).set({ isActive: false }).where(eq(scoringConfig.isActive, true));
    await tx
      .update(scoringConfig)
      .set({ isActive: true })
      .where(eq(scoringConfig.version, version));
  });
}
