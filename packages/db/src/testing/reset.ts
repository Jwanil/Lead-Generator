import { sql } from 'drizzle-orm';
import type { Db } from '../client';
import { seedReference } from '../reference';

/** Tables resetData never truncates by name. */
export const KEEP_TABLES = ['suppression', 'country_policy'] as const;

/**
 * Empty the test database between tests without dropping schemas: TRUNCATE every public
 * table except `suppression` (append-only; its trigger rejects TRUNCATE) and `country_policy`
 * (`__drizzle_migrations` lives in the `drizzle` schema and is never touched), with
 * RESTART IDENTITY CASCADE, then seedReference (draft policies, mailboxes `in`/`us`,
 * kill switch off, default API budgets).
 *
 * country_policy.reviewed_by references app_user, so the CASCADE from app_user empties it as
 * well, and seedReference re-inserts the three draft policies: every test starts from
 * unreviewed drafts (call reviewPolicies to review them). Suppression rows survive, so tests
 * use unique addresses for them.
 */
export async function resetData(db: Db): Promise<void> {
  const { rows } = await db.execute<{ tablename: string }>(
    sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  const tables = rows
    .map((r) => r.tablename)
    .filter((t) => !(KEEP_TABLES as readonly string[]).includes(t));
  if (tables.length) {
    const list = sql.join(
      tables.map((t) => sql.identifier(t)),
      sql`, `,
    );
    await db.execute(sql`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
  }
  await seedReference(db, {});
}
