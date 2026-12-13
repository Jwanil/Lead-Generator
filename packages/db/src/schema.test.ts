import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import {
  activity,
  campaign,
  company,
  countryPolicy,
  draftStatus,
  lead,
  suppression,
  user,
} from './schema';
import { createTestDb, resetAndMigrate, testDatabaseUrl } from './test-helpers';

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
  // Phases 1-7
  'mailbox',
  'app_setting',
  'holiday',
  'scoring_config',
  'meeting',
  'consent',
  'data_request',
  'conversion_model',
  'experiment',
  'weekly_report',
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
  it('creates exactly the 25 tables', async () => {
    const res = await db.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = res.rows.map((r) => r.table_name);
    expect(names.sort()).toEqual([...TABLES].sort());
    expect(TABLES).toHaveLength(25);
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
        // Phases 1-7
        'company_domain_idx',
        'company_phone_idx',
        'company_match_text_trgm_idx',
        'contact_company_email_uq',
        'lead_stage_idx',
        'lead_grade_idx',
        'lead_company_campaign_uq',
        'draft_status_idx',
        'message_mailbox_provider_uq',
        'message_thread_id_idx',
        'message_rfc_message_id_idx',
        'message_direction_sent_at_idx',
        'message_to_domain_sent_at_idx',
        'api_usage_provider_at_idx',
        'scoring_config_one_active_uq',
        'conversion_model_one_active_uq',
      ]),
    );
  });

  it('allows one lead per (company, campaign), counting NULL campaigns as equal', async () => {
    const [co] = await db
      .insert(company)
      .values({ name: 'Uniq Dental', nameSource: 'manual', country: 'US', source: 'manual' })
      .returning();
    const [camp] = await db
      .insert(campaign)
      .values({ name: 'Uniq campaign', country: 'US' })
      .returning();

    await db.insert(lead).values({ companyId: co!.id, campaignId: camp!.id });
    const dupe = await pgError(db.insert(lead).values({ companyId: co!.id, campaignId: camp!.id }));
    expect(dupe?.cause?.constraint).toBe('lead_company_campaign_uq');

    await db.insert(lead).values({ companyId: co!.id, campaignId: null });
    const nullDupe = await pgError(db.insert(lead).values({ companyId: co!.id, campaignId: null }));
    expect(nullDupe?.cause?.constraint).toBe('lead_company_campaign_uq');

    // ON CONFLICT DO NOTHING (what discovery uses) inserts nothing on a re-run.
    const rerun = await db
      .insert(lead)
      .values({ companyId: co!.id, campaignId: camp!.id })
      .onConflictDoNothing()
      .returning();
    expect(rerun).toHaveLength(0);
  });

  it('announces each new activity row on leadgen_activity', async () => {
    const [co] = await db
      .insert(company)
      .values({ name: 'Notify Bakery', nameSource: 'manual', country: 'IN', source: 'manual' })
      .returning();
    const [l] = await db.insert(lead).values({ companyId: co!.id }).returning();

    const listener = new pg.Client({ connectionString: testDatabaseUrl });
    await listener.connect();
    try {
      await listener.query('LISTEN leadgen_activity');
      const received = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no notification within 5s')), 5_000);
        listener.on('notification', (msg) => {
          clearTimeout(timer);
          resolve(msg.payload ?? '');
        });
      });
      await db.insert(activity).values({ leadId: l!.id, actor: 'system', type: 'lead.created' });
      expect(JSON.parse(await received)).toEqual({ leadId: l!.id, type: 'lead.created' });
    } finally {
      await listener.end();
    }
  });

  it('has the draft status sending', async () => {
    expect(draftStatus.enumValues).toContain('sending');
    const res = await db.execute<{ v: string }>(
      sql`SELECT unnest(enum_range(NULL::draft_status))::text AS v`,
    );
    expect(res.rows.map((r) => r.v)).toContain('sending');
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
