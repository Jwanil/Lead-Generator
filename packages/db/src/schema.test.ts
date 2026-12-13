import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { countryPolicy, suppression, user } from './schema';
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

/** The Postgres error behind a rejected query (Drizzle wraps it as `cause`). */
async function pgError(query: Promise<unknown>) {
  return query.then(
    () => null,
    (e: unknown) =>
      e as { cause?: { code?: string; column?: string; constraint?: string; message?: string } },
  );
}

beforeAll(async () => {
  await resetAndMigrate(db);
});

afterAll(async () => {
  await pool.end();
});

describe('schema', () => {
  it('creates exactly the 15 tables', async () => {
    const res = await db.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = res.rows.map((r) => r.table_name);
    expect(names.sort()).toEqual([...TABLES].sort());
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

    for (const stmt of [
      sql`UPDATE suppression SET reason = 'bounced'`,
      sql`DELETE FROM suppression`,
      sql`TRUNCATE suppression`,
    ]) {
      const err = await pgError(db.execute(stmt));
      expect(err?.cause?.message).toMatch(/append-only/);
    }
  });

  it('requires an email or a domain on suppression rows, stored lower-case', async () => {
    const noTarget = await pgError(db.insert(suppression).values({ reason: 'manual' }));
    expect(noTarget?.cause?.constraint).toBe('suppression_email_or_domain');

    const upperEmail = await pgError(
      db.insert(suppression).values({ email: 'Someone@Example.test', reason: 'manual' }),
    );
    expect(upperEmail?.cause?.constraint).toBe('suppression_email_lower');

    const upperDomain = await pgError(
      db.insert(suppression).values({ domain: 'Example.test', reason: 'manual' }),
    );
    expect(upperDomain?.cause?.constraint).toBe('suppression_domain_lower');

    await db.insert(suppression).values({ domain: 'example.test', reason: 'legal_request' });
  });

  it('indexes suppression lookups and foreign-key columns', async () => {
    const res = await db.execute<{ indexname: string }>(
      sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
    );
    expect(res.rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining([
        'suppression_email_idx',
        'suppression_domain_idx',
        'lead_company_id_idx',
        'lead_campaign_id_idx',
        'draft_lead_id_idx',
        'message_lead_id_idx',
        'activity_lead_id_idx',
        'score_event_lead_id_idx',
        'need_signal_lead_id_idx',
        'contact_company_id_idx',
        'audit_company_id_idx',
      ]),
    );
  });

  it('keeps the reviewer of a country policy sign-off (ON DELETE RESTRICT)', async () => {
    const [reviewer] = await db
      .insert(user)
      .values({ email: 'reviewer@example.test', role: 'reviewer' })
      .returning();
    await db.insert(countryPolicy).values({
      country: 'ZZ',
      tier: 'restricted',
      reviewedBy: reviewer!.id,
      reviewedAt: new Date(),
    });
    const err = await pgError(db.execute(sql`DELETE FROM app_user WHERE id = ${reviewer!.id}`));
    expect(err?.cause?.code).toBe('23503');
  });

  it('requires consent_basis on contact (no default)', async () => {
    const err = await pgError(
      db.execute(
        sql`INSERT INTO contact (company_id, email) VALUES (gen_random_uuid(), 'x@example.test')`,
      ),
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
