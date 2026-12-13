/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 6 implements this */
// Task 2 stub. Task 6 replaces the body, not the signature.
import type { DbOrTx } from './activity';

export async function holidaySet(
  db: DbOrTx,
  country: string,
  fromIso: string,
  toIso: string,
): Promise<Set<string>> {
  throw new Error('not implemented: holidaySet');
}
