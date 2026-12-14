import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_API_BUDGETS } from '@leadgen/core/usage';
import {
  DRAFT_COUNTRY_POLICIES,
  findUserByEmail,
  referenceMailboxes,
  seedReference,
} from './reference';
import { appSetting, campaign, company, countryPolicy, lead, mailbox, user } from './schema';
import { createTestDb, resetAndMigrate } from './test-helpers';

const { db, pool } = createTestDb();

beforeAll(async () => {
  await resetAndMigrate(db);
});
afterAll(async () => {
  await pool.end();
});

const count = async (t: typeof user | typeof countryPolicy | typeof campaign | typeof company) =>
  (await db.select({ c: sql<number>`count(*)::int` }).from(t))[0]!.c;

describe('seedReference', () => {
  it('creates only the draft policies when ADMIN_EMAIL is unset', async () => {
    expect(await seedReference(db, {})).toEqual({ adminEmail: null });
    expect(await count(user)).toBe(0);
    expect(await count(countryPolicy)).toBe(3);
  });

  it('creates the admin app_user (normalised email) and no fake data', async () => {
    const res = await seedReference(db, { ADMIN_EMAIL: '  Owner@Example.TEST ' });
    expect(res).toEqual({ adminEmail: 'owner@example.test' });
    const rows = await db.select().from(user);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: 'owner@example.test', role: 'admin' });
    expect(rows[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await count(campaign)).toBe(0);
    expect(await count(company)).toBe(0);
    expect((await db.select({ c: sql<number>`count(*)::int` }).from(lead))[0]!.c).toBe(0);

    const policies = await db.select().from(countryPolicy).orderBy(countryPolicy.country);
    expect(policies.map((p) => p.country)).toEqual(['GB', 'IN', 'US']);
    for (const p of policies) {
      expect(p).toMatchObject({ emailAllowed: false, reviewedBy: null, reviewedAt: null });
    }
  });

  it('never reverts a reviewed policy row or changes an existing user', async () => {
    const [admin] = await db.select().from(user);
    const reviewedAt = new Date('2026-11-01T10:00:00.000Z');
    await db
      .update(countryPolicy)
      .set({
        emailAllowed: true,
        privacyNoticeUrl: 'https://example.test/privacy',
        dailyCap: 12,
        reviewedBy: admin!.id,
        reviewedAt,
      })
      .where(eq(countryPolicy.country, 'IN'));
    await db.update(user).set({ role: 'reviewer' }).where(eq(user.id, admin!.id));
    const before = await db.select().from(countryPolicy).orderBy(countryPolicy.country);

    await seedReference(db, { ADMIN_EMAIL: 'owner@example.test' });
    await seedReference(db, { ADMIN_EMAIL: 'OWNER@example.test' });

    expect(await db.select().from(countryPolicy).orderBy(countryPolicy.country)).toEqual(before);
    const [inPolicy] = await db.select().from(countryPolicy).where(eq(countryPolicy.country, 'IN'));
    expect(inPolicy).toMatchObject({
      emailAllowed: true,
      dailyCap: 12,
      reviewedBy: admin!.id,
      reviewedAt,
    });
    expect(await db.select().from(user)).toEqual([{ ...admin, role: 'reviewer' }]);
  });

  it('defines IN and US as primary markets with email off', () => {
    const byCountry = Object.fromEntries(DRAFT_COUNTRY_POLICIES.map((p) => [p.country, p]));
    expect(byCountry.IN).toMatchObject({ tier: 'primary', emailAllowed: false });
    expect(byCountry.US).toMatchObject({ tier: 'primary', emailAllowed: false });
  });
});

describe('reference mailboxes and settings', () => {
  it('inserts mailboxes in and us (defaults), the kill switch off and the API budgets', async () => {
    const boxes = await db.select().from(mailbox).orderBy(mailbox.id);
    expect(boxes.map((b) => [b.id, b.country, b.fromAddress, b.unsubscribeAddress])).toEqual([
      ['in', 'IN', 'outreach-in@example.com', 'unsubscribe-in@example.com'],
      ['us', 'US', 'outreach-us@example.com', 'unsubscribe-us@example.com'],
    ]);
    expect(boxes.every((b) => b.provider === 'fake' && b.dailyNewContactCap === 30)).toBe(true);
    const settings = Object.fromEntries(
      (await db.select().from(appSetting)).map((r) => [r.key, r.value]),
    );
    expect(settings).toEqual({ kill_switch: { engaged: false }, api_budgets: DEFAULT_API_BUDGETS });
  });

  it('never changes an existing mailbox or setting', async () => {
    await db
      .update(mailbox)
      .set({ paused: true, dailyNewContactCap: 5 })
      .where(eq(mailbox.id, 'in'));
    await db
      .update(appSetting)
      .set({ value: { engaged: true } })
      .where(eq(appSetting.key, 'kill_switch'));
    await seedReference(db, { MAILBOX_IN_FROM: 'changed@example.com', MAILER: 'gmail' });
    const [box] = await db.select().from(mailbox).where(eq(mailbox.id, 'in'));
    expect(box).toMatchObject({
      paused: true,
      dailyNewContactCap: 5,
      fromAddress: 'outreach-in@example.com',
    });
    const [ks] = await db.select().from(appSetting).where(eq(appSetting.key, 'kill_switch'));
    expect(ks?.value).toEqual({ engaged: true });
  });

  it('takes addresses and provider from env, treating empty values as unset', () => {
    const [inBox, usBox] = referenceMailboxes({
      MAILER: 'zoho',
      MAILBOX_IN_FROM: 'hello@in.mail.example',
      MAILBOX_US_UNSUBSCRIBE: '',
    });
    expect(inBox).toMatchObject({ provider: 'zoho', fromAddress: 'hello@in.mail.example' });
    expect(usBox).toMatchObject({ unsubscribeAddress: 'unsubscribe-us@example.com' });
    expect(() => referenceMailboxes({ MAILER: 'ses' })).toThrow(/MAILER/);
  });
});

describe('findUserByEmail', () => {
  it('matches case-insensitively and returns null for unknown emails', async () => {
    const found = await findUserByEmail(db, ' OWNER@example.test');
    expect(found).toMatchObject({ email: 'owner@example.test' });
    expect(await findUserByEmail(db, 'nobody@example.test')).toBeNull();
  });
});
