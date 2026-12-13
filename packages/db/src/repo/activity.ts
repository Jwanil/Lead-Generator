import type { Db } from '../client';
import { activity } from '../schema';

/** A transaction handle from `db.transaction(async (tx) => …)`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Repo functions take either the client or a transaction. */
export type DbOrTx = Db | Tx;

/**
 * Append one activity row. Every job writes one (AGENTS: jobs are idempotent and leave an
 * activity trail). Payloads hold ids and codes only, never email bodies or addresses.
 * `type` is one of ACTIVITY_TYPES from @leadgen/core/domain.
 */
export async function recordActivity(
  db: DbOrTx,
  a: {
    leadId: string;
    actor: 'system' | 'user' | 'llm';
    type: string;
    payload?: Record<string, unknown>;
  },
): Promise<void> {
  await db.insert(activity).values({
    leadId: a.leadId,
    actor: a.actor,
    type: a.type,
    payload: a.payload ?? null,
  });
}
