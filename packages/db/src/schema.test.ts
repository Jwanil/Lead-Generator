import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { suppression } from './schema';
import { createTestDb, resetAndMigrate } from './test-helpers';

const TABLES = [
  'campaign',
  'company',
  'contact',
  'lead',
  'audit',
  'need_signal',
  'draft',
  'message',
  'country_policy',
  'suppression',
  'activity',
  'score_event',
  'api_usage',
  'export_log',
  'app_user',
];

const { db, pool } = createTestDb();

beforeAll(async () => {
  await resetAndMigrate(db);
});

afterAll(async () => {
  await pool.end();
});

describe('schema', () => {
  it('creates all 15 tables', async () => {
    const res = await db.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = res.rows.map((r) => r.table_name);
    expect(names).toEqual(expect.arrayContaining(TABLES));
    expect(TABLES).toHaveLength(15);
  });

  it('installs pg_trgm', async () => {
    const res = await db.execute(sql`SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`);
    expect(res.rows).toHaveLength(1);
  });

  it('allows inserting a suppression row but rejects UPDATE and DELETE', async () => {
    const [row] = await db
      .insert(suppression)
      .values({ email: 'nobody@example.test', reason: 'manual' })
      .returning();
    expect(row?.id).toBeDefined();

    await expect(db.execute(sql`UPDATE suppression SET reason = 'bounced'`)).rejects.toThrow();
    await expect(db.execute(sql`DELETE FROM suppression`)).rejects.toThrow();
    await expect(db.execute(sql`TRUNCATE suppression`)).rejects.toThrow();
  });

  it('requires consent_basis on contact (no default)', async () => {
    const err = await db
      .execute(
        sql`INSERT INTO contact (company_id, email) VALUES (gen_random_uuid(), 'x@example.test')`,
      )
      .then(
        () => null,
        (e: unknown) => e as { cause?: { code?: string; column?: string } },
      );
    expect(err?.cause?.code).toBe('23502');
    expect(err?.cause?.column).toBe('consent_basis');
  });

  it('documents places-sourced fields in the database', async () => {
    const res = await db.execute<{ c: string | null }>(
      sql`SELECT obj_description('company'::regclass, 'pg_class') AS c`,
    );
    expect(res.rows[0]?.c).toMatch(/never exported/);
    const col = await db.execute<{ c: string | null }>(
      sql`SELECT col_description('company'::regclass, attnum) AS c FROM pg_attribute WHERE attrelid = 'company'::regclass AND attname = 'phone_e164'`,
    );
    expect(col.rows[0]?.c).toMatch(/never exported/);
  });
});
