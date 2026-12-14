import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { recordActivity } from '../repo/activity';
import {
  activity,
  appSetting,
  company,
  countryPolicy,
  lead,
  mailbox,
  suppression,
} from '../schema';
import {
  TEST_COMPANY_DETAILS,
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
  reviewPolicies,
} from './index';

const { db, pool } = createTestDb();

beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

const count = async (t: typeof company | typeof lead | typeof suppression) =>
  (await db.select({ c: sql<number>`count(*)::int` }).from(t))[0]!.c;

describe('resetData', () => {
  it('empties data tables, keeps suppression rows and re-seeds reference data', async () => {
    await insertCompanyLead(db, 'IN');
    const unique = `kept-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    await db.insert(suppression).values({ email: unique, reason: 'manual' });
    await db
      .update(appSetting)
      .set({ value: { engaged: true } })
      .where(eq(appSetting.key, 'kill_switch'));

    await resetData(db);

    expect(await count(company)).toBe(0);
    expect(await count(lead)).toBe(0);
    expect(await db.select().from(suppression).where(eq(suppression.email, unique))).toHaveLength(
      1,
    );
    const [ks] = await db.select().from(appSetting).where(eq(appSetting.key, 'kill_switch'));
    expect(ks?.value).toEqual({ engaged: false });
    expect((await db.select().from(mailbox)).map((m) => m.id).sort()).toEqual(['in', 'us']);
    expect(await db.select().from(countryPolicy)).toHaveLength(3);
  });
});

describe('factories', () => {
  it('build IN and US leads with their presets', async () => {
    const inLead = await insertCompanyLead(db, 'IN', { campaign: true });
    const usLead = await insertCompanyLead(db, 'US');
    expect(inLead.company).toMatchObject({
      country: 'IN',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      city: 'Ahmedabad',
    });
    expect(inLead.company.phoneE164).toMatch(/^\+919876500\d{3}$/);
    expect(inLead.company.placeId).toMatch(/^FAKE_IN_/);
    expect(inLead.company.domain).toMatch(/\.example$/);
    expect(inLead.campaign?.country).toBe('IN');
    expect(inLead.lead.campaignId).toBe(inLead.campaign?.id);
    expect(usLead.company).toMatchObject({
      country: 'US',
      timezone: 'America/Chicago',
      currency: 'USD',
      city: 'Austin',
    });
    expect(usLead.company.phoneE164).toMatch(/^\+151255501\d{2}$/);
    expect(usLead.lead.stage).toBe('new');

    const c = await insertContact(db, { companyId: inLead.company.id });
    const d = await insertDraft(db, { leadId: inLead.lead.id, contactId: c.id });
    expect(d).toMatchObject({
      status: 'pending_approval',
      originalSubject: d.subject,
      originalBody: d.body,
    });
    const m = await insertMessage(db, {
      leadId: inLead.lead.id,
      direction: 'out',
      mailboxId: 'in',
    });
    expect(m.rfcMessageId).toMatch(/^<.+@outreach\.example>$/);
  });

  it('reviewPolicies marks IN and US reviewed, optionally for every day and hour', async () => {
    const admin = await insertUser(db, 'admin');
    await reviewPolicies(db, admin.id, { allDays: true });
    const rows = await db.select().from(countryPolicy).orderBy(countryPolicy.country);
    const by = Object.fromEntries(rows.map((r) => [r.country, r]));
    for (const cc of ['IN', 'US']) {
      expect(by[cc]).toMatchObject({
        emailAllowed: true,
        reviewedBy: admin.id,
        sendDays: [1, 2, 3, 4, 5, 6, 7],
        sendWindowLocal: '00:00-24:00',
      });
    }
    expect(by.GB).toMatchObject({ emailAllowed: false, reviewedBy: null });
  });

  it('exposes complete test company details', () => {
    expect(Object.values(TEST_COMPANY_DETAILS).every(Boolean)).toBe(true);
  });
});

describe('recordActivity', () => {
  it('appends an activity row with actor, type and payload', async () => {
    const { lead: l } = await insertCompanyLead(db, 'US');
    await recordActivity(db, {
      leadId: l.id,
      actor: 'system',
      type: 'lead.created',
      payload: { via: 'text' },
    });
    await db.transaction((tx) => recordActivity(tx, { leadId: l.id, actor: 'user', type: 'note' }));
    const rows = await db
      .select()
      .from(activity)
      .where(eq(activity.leadId, l.id))
      .orderBy(activity.at);
    expect(rows.map((r) => [r.actor, r.type, r.payload])).toEqual([
      ['system', 'lead.created', { via: 'text' }],
      ['user', 'note', null],
    ]);
  });
});
