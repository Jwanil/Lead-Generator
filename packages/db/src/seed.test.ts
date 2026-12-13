import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, isNotNull, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { seed } from './seed';
import { campaign, company, countryPolicy, lead, suppression, user } from './schema';
import { createTestDb, resetAndMigrate } from './test-helpers';

const { db, pool } = createTestDb();

async function counts() {
  const n = async (t: PgTable) =>
    (await db.select({ c: sql<number>`count(*)::int` }).from(t))[0]!.c;
  return {
    user: await n(user),
    policy: await n(countryPolicy),
    campaign: await n(campaign),
    company: await n(company),
    lead: await n(lead),
    suppression: await n(suppression),
  };
}

beforeAll(async () => {
  await resetAndMigrate(db);
});
afterAll(async () => {
  await pool.end();
});

describe('seed', () => {
  it('is idempotent and covers IN and US', async () => {
    await seed(db, { ADMIN_EMAIL: 'seed-admin@example.com' });
    const first = await counts();
    await seed(db, { ADMIN_EMAIL: 'seed-admin@example.com' });
    expect(await counts()).toEqual(first);
    expect(first).toEqual({
      user: 1,
      policy: 3,
      campaign: 2,
      company: 20,
      lead: 20,
      suppression: 0,
    });

    const withPlaceId = await db
      .select({ id: company.id })
      .from(company)
      .where(isNotNull(company.placeId));
    expect(withPlaceId).toHaveLength(0);

    const [admin] = await db.select().from(user);
    expect(admin).toMatchObject({ email: 'seed-admin@example.com', role: 'admin' });

    const countries = await db.selectDistinct({ c: company.country }).from(company);
    expect(countries.map((r) => r.c).sort()).toEqual(['IN', 'US']);

    for (const country of ['IN', 'US']) {
      const [p] = await db.select().from(countryPolicy).where(eq(countryPolicy.country, country));
      expect(p).toMatchObject({
        tier: 'primary',
        emailAllowed: false,
        reviewedAt: null,
        reviewedBy: null,
        dailyCap: 30,
      });
    }
    const [gb] = await db.select().from(countryPolicy).where(eq(countryPolicy.country, 'GB'));
    expect(gb).toMatchObject({ tier: 'secondary', emailAllowed: false, allowSoleTraders: false });
  });
});
