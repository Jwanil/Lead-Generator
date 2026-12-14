import type { Role } from '@leadgen/core/domain';
import type { Db } from '@leadgen/db';
import type { createLogger, Enqueue, Integrations } from '@leadgen/integrations';
import { auth } from '@/auth';
import { getDb, getEnqueue, getIntegrations, getLogger } from '@/server/runtime';

export interface SessionInfo {
  /** app_user uuid */
  userId: string;
  email: string;
  role: Role;
}

/** What every tRPC procedure receives. Tests build one with createTestCaller (test-utils.ts). */
export interface Context {
  session: SessionInfo | null;
  db: Db;
  enqueue: Enqueue;
  /** Built on first use, so a procedure that needs no provider never fails on missing keys. */
  getIntegrations: () => Integrations;
  logger: ReturnType<typeof createLogger>;
}

/**
 * The request context: the Auth.js session (null when signed out) and the process singletons.
 * `req` is accepted for the fetch adapter; auth() reads the request cookies itself.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- part of the adapter contract
export async function createContext(_opts: { req?: Request } = {}): Promise<Context> {
  const s = await auth();
  const session: SessionInfo | null =
    s?.user?.id && s.user.email && s.user.role
      ? { userId: s.user.id, email: s.user.email, role: s.user.role }
      : null;
  return {
    session,
    db: getDb(),
    enqueue: getEnqueue(),
    getIntegrations,
    logger: getLogger(),
  };
}
