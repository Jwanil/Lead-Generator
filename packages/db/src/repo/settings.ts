/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 9 implements these */
// Task 2 stub. Task 9 replaces the bodies, not the signatures.
import type { z } from 'zod';
import type { ApiBudgets } from '@leadgen/core/usage';
import type { DbOrTx } from './activity';

export async function getSetting<T>(
  db: DbOrTx,
  key: string,
  schema: z.ZodType<T>,
  fallback: T,
): Promise<T> {
  throw new Error('not implemented: getSetting');
}

export async function setSetting(
  db: DbOrTx,
  key: string,
  value: unknown,
  userId: string | null,
): Promise<void> {
  throw new Error('not implemented: setSetting');
}

export async function getKillSwitch(db: DbOrTx): Promise<boolean> {
  throw new Error('not implemented: getKillSwitch');
}

export async function setKillSwitch(db: DbOrTx, engaged: boolean, userId: string): Promise<void> {
  throw new Error('not implemented: setKillSwitch');
}

export async function getApiBudgets(db: DbOrTx): Promise<ApiBudgets> {
  throw new Error('not implemented: getApiBudgets');
}
